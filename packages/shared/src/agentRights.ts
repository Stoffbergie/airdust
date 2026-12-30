import type { AgentChange, AgentLevel, AgentRights, SourceKind } from "@airdust/contracts";

import { isChatSource } from "./chatSources.ts";

/** What a connection may do at most, each including the ones before it. */
export const AGENT_LEVELS: ReadonlyArray<AgentLevel> = ["read", "draft", "write"];

const READING = "read";
/**
 * Versions up to 0.2.2 signed every connection with a `draft` group nobody had agreed to, so that
 * one means nothing. Later ones signed this without an account, for the mail accounts it reads.
 */
const DRAFTING = "write-drafts";
const SENDING = "send-replies";
const MAIL_ACCOUNT = "mail:";
const CALENDAR_ACCOUNT = "calendar:";

/** What a connection may do when its signed record does not say otherwise. */
export const NO_RIGHTS: AgentRights = { read: [], draft: [], write: [] };

/**
 * Whether a connection can write in an account: answer what people write there, or add events to a
 * calendar that takes changes. Airdust only reads WhatsApp.
 */
export function canWriteIn(account: {
  readonly source?: SourceKind | undefined;
  readonly readOnly?: boolean | undefined;
}): boolean {
  const { source, readOnly } = account;
  if (source === "calendar") return readOnly !== true;
  return source === "mail" || (isChatSource(source) && source !== "whatsapp");
}

/** Whether an account is a calendar, also when it is not set up any more. */
export function isCalendarId(accountId: string): boolean {
  return accountId.startsWith(CALENDAR_ACCOUNT);
}

/** What a connection can send by itself from accounts: messages, events with invites, or both. */
export type SendingKind = "messages" | "events" | "both";

export function findSendingKind(accountIds: ReadonlyArray<string>): SendingKind {
  if (!accountIds.some(isCalendarId)) return "messages";
  return accountIds.every(isCalendarId) ? "events" : "both";
}

/** Takes away every right that a lower level does not give. */
export function withoutLooseRights(rights: AgentRights): AgentRights {
  const read = [...new Set(rights.read)];
  const draft = read.filter((id) => rights.draft.includes(id));
  const write = draft.filter((id) => rights.write.includes(id));
  return { read, draft, write };
}

function listAccounts(groups: ReadonlyArray<string>, right: string): Array<string> {
  const prefix = `${right}:`;
  return groups.flatMap((group) => (group.startsWith(prefix) ? [group.slice(prefix.length)] : []));
}

/** Reads what the signed columns of a connection allow. Anything unknown in them allows nothing. */
export function parseAgentRights(signed: {
  readonly accountIds: ReadonlyArray<string>;
  readonly groups: ReadonlyArray<string>;
}): AgentRights {
  const { accountIds, groups } = signed;
  if (!groups.includes(READING)) return NO_RIGHTS;
  const fromBefore = groups.includes(DRAFTING)
    ? accountIds.filter((id) => id.startsWith(MAIL_ACCOUNT))
    : [];
  return withoutLooseRights({
    read: accountIds,
    draft: [...listAccounts(groups, DRAFTING), ...fromBefore],
    write: listAccounts(groups, SENDING),
  });
}

/** Writes rights the way they are signed, naming the accounts of each. */
export function toAgentGroups(rights: AgentRights): Array<string> {
  return [
    READING,
    ...rights.draft.map((id) => `${DRAFTING}:${id}`),
    ...rights.write.map((id) => `${SENDING}:${id}`),
  ];
}

/** The highest thing a connection may do in any of its accounts. */
export function levelOf(rights: AgentRights): AgentLevel {
  return AGENT_LEVELS.findLast((level) => rights[level].length > 0) ?? "read";
}

/** The highest thing a connection may do in one account that it reads. */
export function levelInAccount(rights: AgentRights, accountId: string): AgentLevel {
  return AGENT_LEVELS.findLast((level) => rights[level].includes(accountId)) ?? "read";
}

function moveToLevel(
  rights: AgentRights,
  level: AgentLevel,
  canAnswer: (accountId: string) => boolean,
): AgentRights {
  if (level === "read") return { ...rights, draft: [], write: [] };
  const draft = rights.draft.length > 0 ? rights.draft : rights.read.filter(canAnswer);
  if (level === "draft") return { ...rights, draft, write: [] };
  const write = rights.write.length > 0 ? rights.write : draft.filter(canAnswer);
  return { ...rights, draft, write };
}

/** Gives accounts exactly one level, or the nearest one they can be used at. */
function setLevelIn(
  rights: AgentRights,
  { level, accountIds }: { readonly level: AgentLevel; readonly accountIds: ReadonlyArray<string> },
  canAnswer: (accountId: string) => boolean,
): AgentRights {
  const others = (right: AgentLevel) => rights[right].filter((id) => !accountIds.includes(id));
  const answering = (right: "draft" | "write") =>
    accountIds.filter((id) => rights[right].includes(id) || canAnswer(id));
  return {
    ...rights,
    read: [...others("read"), ...accountIds],
    draft: level === "read" ? others("draft") : [...others("draft"), ...answering("draft")],
    write: level === "write" ? [...others("write"), ...answering("write")] : others("write"),
  };
}

/**
 * Works out what a connection may do after a change. A higher level starts with every account it
 * can be used in, and an account that loses a right loses the higher ones with it.
 */
export function changeAgentRights(
  rights: AgentRights,
  change: AgentChange,
  canAnswer: (accountId: string) => boolean,
): AgentRights {
  if ("level" in change) {
    const { level, accountIds } = change;
    return withoutLooseRights(
      accountIds === undefined
        ? moveToLevel(rights, level, canAnswer)
        : setLevelIn(rights, { level, accountIds }, canAnswer),
    );
  }
  const { right, accountIds, enabled } = change;
  const others = rights[right].filter((id) => !accountIds.includes(id));
  const usable = right === "read" ? accountIds : accountIds.filter(canAnswer);
  return withoutLooseRights({ ...rights, [right]: enabled ? [...others, ...usable] : others });
}

/** Whether rights hold anything that they did not before, which the owner has to confirm. */
export function isWidened(before: AgentRights, after: AgentRights): boolean {
  return AGENT_LEVELS.some((level) => after[level].some((id) => !before[level].includes(id)));
}
