import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import {
  accountSpecifier,
  indent,
  lines,
  messageSpecifier,
  quoteText,
  type ScriptMailbox,
} from "./appleScriptText.ts";
import { lookupMailScriptTargets, type MailScriptTarget } from "./mailEnvelopeLookup.ts";
import type { MailScriptRunner } from "./mailScripting.ts";

/** Supported native Apple Mail triage writeback operations. */
export type MailWritebackAction =
  | "markRead"
  | "markUnread"
  | "flag"
  | "unflag"
  | "trash"
  | "archive";

/** Result of attempting a native Apple Mail triage writeback. */
export interface MailWritebackResult {
  readonly ok: boolean;
  readonly applied: number;
  readonly skippedReason?: string | undefined;
}

const ARCHIVE_CANDIDATES = ["Archive", "Archives", "[Gmail]/All Mail"] as const;

function buildArchiveLookupLines(accountUuid: string): ReadonlyArray<string> {
  const candidates = ARCHIVE_CANDIDATES.map(quoteText).join(", ");
  return [
    `set targetAccount to ${accountSpecifier(accountUuid)}`,
    'set archiveName to ""',
    `repeat with candidateName in {${candidates}}`,
    ...indent(1, [
      'if archiveName is "" then',
      ...indent(1, [
        "if exists mailbox (contents of candidateName) of targetAccount then set archiveName to (contents of candidateName)",
      ]),
      "end if",
    ]),
    "end repeat",
    'if archiveName is "" then return "noArchive"',
  ];
}

function buildActionCommand(action: MailWritebackAction, msgExpr: string): string {
  switch (action) {
    case "markRead":
      return `set read status of (${msgExpr}) to true`;
    case "markUnread":
      return `set read status of (${msgExpr}) to false`;
    case "flag":
      return `set flagged status of (${msgExpr}) to true`;
    case "unflag":
      return `set flagged status of (${msgExpr}) to false`;
    case "trash":
      return `delete (${msgExpr})`;
    case "archive":
      return `move (${msgExpr}) to mailbox archiveName of targetAccount`;
  }
}

function buildMailActionScript(
  action: MailWritebackAction,
  mailbox: ScriptMailbox,
  rowIds: ReadonlyArray<string>,
): string {
  const perMessage = rowIds.flatMap((rowId) => [
    "try",
    ...indent(1, [
      buildActionCommand(action, messageSpecifier(mailbox, rowId)),
      'set end of outcomes to "ok"',
    ]),
    "on error number errorNumber",
    ...indent(1, ["set end of outcomes to (errorNumber as text)"]),
    "end try",
  ]);
  return lines(
    'tell application "Mail"',
    indent(1, [
      ...(action === "archive" && !mailbox.isLocal
        ? buildArchiveLookupLines(mailbox.accountId)
        : []),
      "set outcomes to {}",
      ...perMessage,
      "set AppleScript's text item delimiters to linefeed",
      "return outcomes as text",
    ]),
    "end tell",
  );
}

function collectMailRowIdsForInbox(store: StoreDb, inboxId: string): Array<string> {
  const inbox = sqlGet<{ readonly source: string; readonly thread_id: string }>(
    store.db,
    `SELECT source, thread_id FROM inbox_items WHERE id = ?`,
    inboxId,
  );
  if (inbox === undefined || inbox.source !== "mail") {
    return [];
  }
  const rows = sqlAll<{ readonly external_id: string }>(
    store.db,
    `SELECT external_id FROM items WHERE thread_id = ? AND source = 'mail'`,
    inbox.thread_id,
  );
  return rows.map((r) => r.external_id).filter((id) => /^\d{1,18}$/.test(id));
}

function groupTargetsByMailbox(
  targets: ReadonlyArray<MailScriptTarget>,
): Map<string, { readonly mailbox: ScriptMailbox; readonly rowIds: Array<string> }> {
  const groups = new Map<
    string,
    { readonly mailbox: ScriptMailbox; readonly rowIds: Array<string> }
  >();
  for (const target of targets) {
    const key = `${target.isLocal ? "local" : target.accountUuid}::${target.mailboxPath.join("/")}`;
    const existing = groups.get(key);
    if (existing !== undefined) {
      existing.rowIds.push(target.rowId);
    } else {
      groups.set(key, {
        mailbox: {
          accountId: target.accountUuid,
          path: target.mailboxPath,
          isLocal: target.isLocal,
        },
        rowIds: [target.rowId],
      });
    }
  }
  return groups;
}

/**
 * Mirrors an inbox mail triage action back to Apple Mail when `mode === "live"` and
 * `store.allowWriteback === true`. Preserves non-destructive Settle semantics for Gmail archive
 * when no safe Archive target applies, and fails soft when Mail or Automation is unavailable.
 */
export async function applyMailTriageWriteback(
  store: StoreDb,
  options: {
    readonly mode: "live" | "local-fixtures";
    readonly inboxId: string;
    readonly action: MailWritebackAction;
    readonly runner: MailScriptRunner;
    readonly lookupTargets?:
      | ((rowIds: ReadonlyArray<string>) => Array<MailScriptTarget>)
      | undefined;
  },
): Promise<MailWritebackResult> {
  if (options.mode !== "live" || !store.allowWriteback) {
    return { ok: false, applied: 0, skippedReason: "writeback_disabled" };
  }
  const rowIds = collectMailRowIdsForInbox(store, options.inboxId);
  if (rowIds.length === 0) {
    return { ok: false, applied: 0, skippedReason: "no_mail_rows" };
  }
  const targets = (options.lookupTargets ?? lookupMailScriptTargets)(rowIds);
  const filtered =
    options.action === "archive" ? targets.filter((t) => !t.isLocal && !t.isGmail) : targets;
  if (filtered.length === 0) {
    return {
      ok: false,
      applied: 0,
      skippedReason:
        options.action === "archive" ? "gmail_or_local_settle_only" : "target_not_found",
    };
  }
  let applied = 0;
  for (const group of groupTargetsByMailbox(filtered).values()) {
    const script = buildMailActionScript(options.action, group.mailbox, group.rowIds);
    const res = await options.runner.runAppleScript(script);
    if (!res.ok) {
      return { ok: false, applied, skippedReason: res.reason };
    }
    applied += res.text.split("\n").filter((line) => line.trim() === "ok").length;
  }
  return { ok: applied > 0, applied };
}
