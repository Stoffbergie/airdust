// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { WrittenText } from "@airdust/contracts";

import type { CalendarPart } from "../../outbox/calendar/mailCalendarPart.ts";
import { readMailBelow } from "../../outbox/mail/originalMail.ts";
import { type OutgoingFile, readOutgoingFiles } from "../../outbox/outgoingFiles.ts";
import type { SendCheck } from "../../outbox/sendPermission.ts";
import { indent, lines, mailboxPathText, quoteText } from "../appleMail/appleScriptText.ts";
import { runWithFastMail } from "../appleMail/mailPace.ts";
import type { MailScriptRunner, MailScriptRunResult } from "../appleMail/mailScripting.ts";
import { keepMailOutOfSight } from "../appleMail/mailViewers.ts";
import { runScriptWithMailOpen } from "../appleMail/openMail.ts";
import { findImportedMailboxPath } from "../reading/mailEnvelopeLookup.ts";
import { buildRfc822PlainTextMessage, toMbox } from "./rfc822Mbox.ts";

/** Custom AppleScript error raised when Mail refuses the requested sender identity. */
export const SENDER_REJECTED_ERROR = 1001;
/** Custom AppleScript error raised for any failure guaranteed to happen before `send r`. */
export const FAILED_BEFORE_SEND_ERROR = 1002;

const IMPORT_POLL_ATTEMPTS = 35;
const IMPORT_POLL_INTERVAL_MS = 400;
const SEND_SCRIPT_TIMEOUT_MS = 60_000;

/** Verified outbound mail request passed exclusively by `outboxDispatcher.ts`. */
export interface MailSendRequest {
  readonly outboxId: string;
  readonly from: string;
  readonly to: ReadonlyArray<string>;
  readonly cc?: ReadonlyArray<string> | undefined;
  readonly bcc?: ReadonlyArray<string> | undefined;
  readonly subject: string;
  readonly bodyText: string;
  readonly written?: WrittenText | undefined;
  readonly messageId: string;
  readonly inReplyTo?: string | undefined;
  readonly references?: string | undefined;
  readonly attachments?: ReadonlyArray<OutgoingFile> | undefined;
  readonly original?: OutgoingFile | undefined;
  readonly quote?: OutgoingFile | undefined;
  readonly signature?: OutgoingFile | undefined;
  readonly calendar?: CalendarPart | undefined;
}

/** Delivery outcome distinguishing guaranteed pre-send failures from uncertain in-flight states. */
export type MailSendOutcome =
  | { readonly status: "confirmed"; readonly providerRef: string }
  | { readonly status: "failed"; readonly reason: string }
  | { readonly status: "uncertain"; readonly reason: string };

/** Dependencies for executing the Apple Mail import-and-redirect send pipeline. */
export interface MailSendDeps {
  readonly dataDir: string;
  readonly runner: MailScriptRunner;
  /** Says why the mail may not go out any more. Asked right before Mail gets it. */
  readonly findRefusal: SendCheck;
  readonly findImported?: ((packageName: string) => ReadonlyArray<string> | undefined) | undefined;
  readonly pollIntervalMs?: number | undefined;
  readonly pollAttempts?: number | undefined;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function recipientLines(
  kind: "to" | "cc" | "bcc",
  addresses: ReadonlyArray<string>,
): Array<string> {
  return addresses.map(
    (address) =>
      `tell r to make new ${kind} recipient at end of ${kind} recipients with properties {address:${quoteText(address)}}`,
  );
}

/** The message carries its signature already. When Mail adds one for the sender, it goes twice. */
const REMOVE_OWN_SIGNATURE = [
  "try",
  ...indent(1, [
    "if message signature of r is not missing value then set message signature of r to missing value",
  ]),
  "end try",
];

function buildRedirectAndSendScript(options: {
  readonly importedPath: ReadonlyArray<string>;
  readonly sender: string;
  readonly to: ReadonlyArray<string>;
  readonly cc: ReadonlyArray<string>;
  readonly bcc: ReadonlyArray<string>;
}): string {
  const sender = quoteText(options.sender);
  return lines(
    'tell application "Mail"',
    indent(1, [
      "try",
      ...indent(1, [
        `set src to first message of mailbox ${quoteText(mailboxPathText(options.importedPath))}`,
        "set r to redirect src without opening window",
        ...recipientLines("to", options.to),
        ...recipientLines("cc", options.cc),
        ...recipientLines("bcc", options.bcc),
        `set sender of r to ${sender}`,
        "set senderUsed to sender of r",
        "set senderAddressUsed to extract address from senderUsed",
        `if senderAddressUsed is not ${sender} then`,
        ...indent(1, [
          "close r saving no",
          `error "Mail did not take the sender." number ${String(SENDER_REJECTED_ERROR)}`,
        ]),
        "end if",
        ...REMOVE_OWN_SIGNATURE,
      ]),
      "on error errorText number errorNumber",
      ...indent(1, [
        `if errorNumber is ${String(SENDER_REJECTED_ERROR)} or errorNumber is -1743 then error errorText number errorNumber`,
        `error errorText number ${String(FAILED_BEFORE_SEND_ERROR)}`,
      ]),
      "end try",
      "set sent to send r",
      'return (sent as text) & " sender=" & senderUsed',
    ]),
    "end tell",
  );
}

function buildImportScript(packagePath: string): string {
  return `tell application "Mail" to import Mail mailbox at (POSIX file ${quoteText(packagePath)})`;
}

function buildDeleteImportedScript(importedPath: ReadonlyArray<string>): string {
  return lines(
    'tell application "Mail"',
    indent(1, [`delete (first message of mailbox ${quoteText(mailboxPathText(importedPath))})`]),
    "end tell",
  );
}

function classifySendScriptFailure(
  result: Extract<MailScriptRunResult, { ok: false }>,
  refusal: string | undefined,
): MailSendOutcome {
  if (result.reason === "outdated") {
    return { status: "failed", reason: refusal ?? "failed_before_send" };
  }
  if (
    result.reason === "not_darwin" ||
    result.reason === "mail_not_running" ||
    result.reason === "automation_denied"
  ) {
    return { status: "failed", reason: result.reason };
  }
  if (result.reason === "script_failed") {
    if (result.errorNumber === SENDER_REJECTED_ERROR) {
      return { status: "failed", reason: "sender_rejected_by_mail" };
    }
    if (result.errorNumber === FAILED_BEFORE_SEND_ERROR) {
      return { status: "failed", reason: "failed_before_send" };
    }
  }
  return { status: "uncertain", reason: result.reason };
}

async function importTempMbox(
  packageName: string,
  mboxBytes: Uint8Array,
  deps: MailSendDeps,
): Promise<{
  readonly importedPath?: ReadonlyArray<string> | undefined;
  readonly error?: string | undefined;
}> {
  const outgoingDir = NodePath.join(deps.dataDir, "outgoing");
  const packagePath = NodePath.join(outgoingDir, `${packageName}.mbox`);
  NodeFS.mkdirSync(packagePath, { recursive: true, mode: 0o700 });
  try {
    NodeFS.writeFileSync(NodePath.join(packagePath, "mbox"), mboxBytes, { mode: 0o600 });
    const importRes = await runScriptWithMailOpen(
      deps.runner,
      buildImportScript(packagePath),
      SEND_SCRIPT_TIMEOUT_MS,
      () => deps.findRefusal() === undefined,
    );
    if (!importRes.ok) {
      return { error: deps.findRefusal() ?? importRes.reason };
    }
    const lookup = deps.findImported ?? findImportedMailboxPath;
    const attempts = deps.pollAttempts ?? IMPORT_POLL_ATTEMPTS;
    const intervalMs = deps.pollIntervalMs ?? IMPORT_POLL_INTERVAL_MS;
    for (let i = 0; i < attempts; i += 1) {
      const found = lookup(packageName);
      if (found !== undefined) {
        return { importedPath: found };
      }
      await sleep(intervalMs);
    }
    return { error: "import_mailbox_not_found" };
  } finally {
    NodeFS.rmSync(packagePath, { recursive: true, force: true });
  }
}

/**
 * Delivers one verified email through Apple Mail's import -> redirect -> verified-sender -> send
 * pipeline. Only `outboxDispatcher.ts` may ask for it, through `deliver` of `MailWriter` (enforced
 * by Oxlint).
 */
export async function sendMailViaAppleMail(
  input: MailSendRequest,
  deps: MailSendDeps,
): Promise<MailSendOutcome> {
  let mboxBytes: Uint8Array;
  try {
    const now = new Date();
    const raw = buildRfc822PlainTextMessage({
      ...input,
      attachments: readOutgoingFiles(deps.dataDir, input.attachments ?? []),
      original: readMailBelow(deps.dataDir, input),
      date: now,
    });
    mboxBytes = toMbox(raw, now);
  } catch (err) {
    return {
      status: "failed",
      reason: err instanceof Error ? err.message : "invalid_mail_payload",
    };
  }

  return runWithFastMail(() => handToAppleMail(input, mboxBytes, deps));
}

async function handToAppleMail(
  input: MailSendRequest,
  mboxBytes: Uint8Array,
  deps: MailSendDeps,
): Promise<MailSendOutcome> {
  const short = input.outboxId.replace(/[^A-Za-z0-9]/g, "").slice(-10);
  const pkgName = `Airdust${short}${NodeCrypto.randomBytes(4).toString("hex")}`;
  const imported = await importTempMbox(pkgName, mboxBytes, deps);
  if (imported.importedPath === undefined) {
    return { status: "failed", reason: imported.error ?? "import_failed" };
  }

  await keepMailOutOfSight(deps.runner, () => deps.findRefusal() === undefined);
  const sendScript = buildRedirectAndSendScript({
    importedPath: imported.importedPath,
    sender: input.from,
    to: input.to,
    cc: input.cc ?? [],
    bcc: input.bcc ?? [],
  });
  const sendRes = await runScriptWithMailOpen(
    deps.runner,
    sendScript,
    SEND_SCRIPT_TIMEOUT_MS,
    () => deps.findRefusal() === undefined,
  );
  if (!sendRes.ok) {
    const outcome = classifySendScriptFailure(sendRes, deps.findRefusal());
    if (outcome.status === "failed") {
      await deps.runner.runAppleScript(buildDeleteImportedScript(imported.importedPath), 10_000);
    }
    return outcome;
  }
  if (!sendRes.text.trim().startsWith("true")) {
    await deps.runner.runAppleScript(buildDeleteImportedScript(imported.importedPath), 10_000);
    return { status: "failed", reason: "rejected_by_mail" };
  }

  void deps.runner
    .runAppleScript(buildDeleteImportedScript(imported.importedPath), 15_000)
    .catch(() => undefined);
  return { status: "confirmed", providerRef: input.messageId };
}
