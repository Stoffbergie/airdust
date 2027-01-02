import { sqlAll, sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import type { MailChange, MailWritebackAction } from "../../mailApp.ts";
import { ARCHIVE_MAILBOX_NAMES } from "../folders/mailboxCatalog.ts";
import {
  isIndexWrittenSince,
  lookupMailScriptTargets,
  type MailScriptTarget,
} from "../reading/mailEnvelopeLookup.ts";
import type { StoredMailIdentity } from "../store/mailIdentity.ts";
import { readMailCursor } from "../sync/mailCursors.ts";
import {
  accountSpecifier,
  indent,
  mailboxPathText,
  lines,
  mailboxSpecifier,
  messageSpecifier,
  quoteText,
  type ScriptMailbox,
} from "./appleScriptText.ts";
import type { MailScriptRunner } from "./mailScripting.ts";
import { runScriptWithMailOpen } from "./openMail.ts";

/** Outcome of asking Apple Mail to apply one triage change. */
export type MailWritebackResult =
  | { readonly status: "done" }
  | { readonly status: "refused" }
  | { readonly status: "closed" }
  | { readonly status: "unasked" }
  /** Apple Mail's index may not know of the move yet that has to be taken back. */
  | { readonly status: "unknown" }
  | { readonly status: "unavailable"; readonly automationDenied: boolean };

type LookupTargets = (
  messages: ReadonlyArray<StoredMailIdentity>,
  leftOut?: ReadonlyArray<string>,
) => Array<MailScriptTarget> | undefined;

const AUTOMATION_DENIED = "-1743";

function buildArchiveLookupLines(accountUuid: string): ReadonlyArray<string> {
  const candidates = ARCHIVE_MAILBOX_NAMES.map(quoteText).join(", ");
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

/** Has Apple Mail make the folder when it is new and nobody has made it since. */
function buildNewFolderLines(folder: ScriptMailbox): ReadonlyArray<string> {
  return [
    `if not (exists ${mailboxSpecifier(folder)}) then`,
    ...indent(1, [
      `tell ${accountSpecifier(folder.accountId)} to make new mailbox with properties {name:${quoteText(mailboxPathText(folder.path))}}`,
    ]),
    "end if",
  ];
}

function buildActionCommand(
  action: Exclude<MailWritebackAction, "folder">,
  msgExpr: string,
): string {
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

/** Messages that are in one mailbox now, which one script changes together. */
interface MailboxGroup {
  readonly mailbox: ScriptMailbox;
  readonly rowIds: Array<string>;
}

/** What the change needs in the script: the lines before the messages, and the one for each. */
function planCommands(
  change: MailChange,
  { mailbox }: Pick<MailboxGroup, "mailbox">,
): { readonly before: ReadonlyArray<string>; readonly toCommand: (msgExpr: string) => string } {
  if (change.action === "folder") {
    const { folder } = change;
    const target = { accountId: mailbox.accountId, path: folder.path, isLocal: false };
    return {
      before: folder.isNew ? buildNewFolderLines(target) : [],
      toCommand: (msgExpr) => `move (${msgExpr}) to ${mailboxSpecifier(target)}`,
    };
  }
  const { action } = change;
  const needsArchive = action === "archive" && !mailbox.isLocal;
  return {
    before: needsArchive ? buildArchiveLookupLines(mailbox.accountId) : [],
    toCommand: (msgExpr) => buildActionCommand(action, msgExpr),
  };
}

function buildMailActionScript(change: MailChange, group: MailboxGroup): string {
  const { mailbox, rowIds } = group;
  const { before, toCommand } = planCommands(change, group);
  const perMessage = rowIds.flatMap((rowId) => [
    "try",
    ...indent(1, [toCommand(messageSpecifier(mailbox, rowId)), 'set end of outcomes to "ok"']),
    "on error number errorNumber",
    ...indent(1, ["set end of outcomes to (errorNumber as text)"]),
    "end try",
  ]);
  return lines(
    'tell application "Mail"',
    indent(1, [
      ...before,
      "set outcomes to {}",
      ...perMessage,
      "set AppleScript's text item delimiters to linefeed",
      "return outcomes as text",
    ]),
    "end tell",
  );
}

function collectInboxMessages(store: StoreDb, inboxId: string): Array<StoredMailIdentity> {
  const inbox = sqlGet<{ readonly source: string; readonly thread_id: string }>(
    store.db,
    `SELECT source, thread_id FROM inbox_items WHERE id = ?`,
    inboxId,
  );
  if (inbox === undefined || inbox.source !== "mail") {
    return [];
  }
  return sqlAll<StoredMailIdentity>(
    store.db,
    `SELECT external_id, account_id, global_key, sender_email, created_at
     FROM items WHERE thread_id = ? AND source = 'mail' ORDER BY created_at DESC`,
    inbox.thread_id,
  ).filter((row) => /^\d{1,18}$/.test(row.external_id));
}

function groupTargetsByMailbox(
  targets: ReadonlyArray<MailScriptTarget>,
): Map<string, MailboxGroup> {
  const groups = new Map<string, MailboxGroup>();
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

function isActionable(action: MailWritebackAction, target: MailScriptTarget): boolean {
  if (action === "trash") return target.isInInbox;
  if (action !== "archive" && action !== "folder") return true;
  const hasPlace = action === "folder" || target.hasArchive;
  return target.isInInbox && hasPlace && !target.isLocal && !target.isGmail;
}

/** Whether a change takes back a move that Apple Mail made. */
export function isMoveBack(change: MailChange): boolean {
  return change.action === "folder" && change.folder.backFrom !== undefined;
}

/** What is in the inbox again needs no move back, such as when Apple Mail never moved it. */
function canMoveBack(target: MailScriptTarget): boolean {
  return !target.isInInbox && !target.isLocal;
}

function pickNewestMessage(
  messages: ReadonlyArray<StoredMailIdentity>,
  targets: ReadonlyArray<MailScriptTarget>,
): Array<StoredMailIdentity> {
  const inInbox = targets.filter((target) => target.isInInbox);
  const candidates = new Set(
    (inInbox.length > 0 ? inInbox : targets).map((target) => target.message),
  );
  return messages.filter((message) => candidates.has(message)).slice(0, 1);
}

/**
 * Whether Apple Mail still has a message under its own number in the conversation the inbox shows
 * it in. That conversation's id ends in the number Apple Mail gave it.
 */
function isInPlace(target: MailScriptTarget, inboxId: string): boolean {
  const conversationId = /\d+$/.exec(inboxId)?.[0];
  return target.rowId === target.message.external_id && target.conversationId === conversationId;
}

/**
 * Lists the exact Apple Mail messages a triage action should change, empty when there are none. A
 * store from 0.2.2 can show one message as another until it has been read once in full, so before
 * that a conversation is only changed when all its messages are still in their own place.
 */
export function planMailWriteback(
  store: StoreDb,
  options: {
    readonly inboxId: string;
    readonly action: MailWritebackAction;
    readonly lookupTargets?: LookupTargets | undefined;
  },
): Array<StoredMailIdentity> {
  const messages = collectInboxMessages(store, options.inboxId);
  const targets = (options.lookupTargets ?? lookupMailScriptTargets)(messages) ?? [];
  const isStoreReadInFull = readMailCursor(store, "reader_version") !== undefined;
  if (!isStoreReadInFull && !targets.every((target) => isInPlace(target, options.inboxId))) {
    return [];
  }
  if (options.action === "markUnread") return pickNewestMessage(messages, targets);
  return targets
    .filter((target) => isActionable(options.action, target))
    .map((target) => target.message);
}

interface ScriptOutcomes {
  readonly status: "ran";
  readonly outcomes: ReadonlyArray<string>;
}

/**
 * Runs the script of a change and gives what Apple Mail said of each message, or why it never got
 * that far. A closed Mail is only started for it with `canStartMail`.
 */
async function runChangeScript(
  options: { readonly runner: MailScriptRunner; readonly canStartMail?: boolean | undefined },
  script: string,
  stillApplies: () => boolean,
): Promise<ScriptOutcomes | MailWritebackResult> {
  const { runner, canStartMail } = options;
  const result = canStartMail
    ? await runScriptWithMailOpen(runner, script, undefined, stillApplies)
    : await runner.runAppleScript(script, undefined, stillApplies);
  if (result.ok) {
    const outcomes = result.text.split("\n").map((line) => line.trim());
    if (outcomes.includes(AUTOMATION_DENIED)) {
      return { status: "unavailable", automationDenied: true };
    }
    return { status: "ran", outcomes };
  }
  if (result.reason === "script_failed") return { status: "ran", outcomes: ["failed"] };
  if (result.reason === "outdated") return { status: "unasked" };
  if (result.reason === "mail_not_running") return { status: "closed" };
  return { status: "unavailable", automationDenied: result.reason === "automation_denied" };
}

/** Why messages cannot be moved back yet or at all, or nothing when it is certain which they are. */
function findDoubt(
  found: ReadonlyArray<MailScriptTarget>,
  options: {
    readonly messages: ReadonlyArray<StoredMailIdentity>;
    readonly movedAt?: number | undefined;
  },
): MailWritebackResult | undefined {
  const isSeenInInbox = found.some((target) => target.isInInbox);
  if (isSeenInInbox && !isIndexWrittenSince(options.movedAt ?? 0)) return { status: "unknown" };
  const isEachFound = found.length === options.messages.length;
  const isCertain = isEachFound && found.every((copy) => copy.isInInbox || canMoveBack(copy));
  return isCertain ? undefined : { status: "refused" };
}

/**
 * Applies a planned change in Apple Mail, leaving out messages that have since left the inbox. It
 * counts as refused when Apple Mail no longer has one of the messages, or has one in the inbox that
 * can no longer be moved, and as unasked when Apple Mail was not given the change at all. A move
 * back is all or nothing: without being sure which copy each message is, none is moved.
 */
export async function runMailWriteback(
  options: MailChange & {
    readonly messages: ReadonlyArray<StoredMailIdentity>;
    readonly runner: MailScriptRunner;
    readonly canStartMail?: boolean | undefined;
    readonly isAllowed?: (() => boolean) | undefined;
    /** When Apple Mail was done with the move that a move back is for. */
    readonly movedAt?: number | undefined;
    readonly lookupTargets?: LookupTargets | undefined;
  },
): Promise<MailWritebackResult> {
  const lookupTargets = options.lookupTargets ?? lookupMailScriptTargets;
  const isBack = isMoveBack(options);
  const canChange = (target: MailScriptTarget) =>
    isBack ? canMoveBack(target) : isActionable(options.action, target);
  const leftOut = options.action === "folder" ? options.folder.otherCopies : undefined;
  const found = lookupTargets(options.messages, leftOut);
  if (found === undefined) return { status: "unasked" };
  const doubt = isBack ? findDoubt(found, options) : undefined;
  if (doubt !== undefined) return doubt;
  const targets = found.filter(canChange);
  let isRefused =
    found.length < options.messages.length ||
    found.some((target) => target.isInInbox !== isBack && !canChange(target));
  for (const group of groupTargetsByMailbox(targets).values()) {
    const script = buildMailActionScript(options, group);
    const stillApplies = () => {
      if (options.isAllowed?.() === false) return false;
      const current = lookupTargets(options.messages, leftOut)?.filter(canChange) ?? [];
      return group.rowIds.every((rowId) => current.some((target) => target.rowId === rowId));
    };
    const result = await runChangeScript(options, script, stillApplies);
    if (result.status !== "ran") return result;
    if (result.outcomes.some((outcome) => outcome !== "ok")) isRefused = true;
  }
  return { status: isRefused ? "refused" : "done" };
}
