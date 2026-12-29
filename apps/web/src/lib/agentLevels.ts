import type { AgentLevel, AgentRights } from "@airdust/contracts";
import { isPlaceholderAccount } from "@airdust/shared/accountKey";
import { canAnswerFrom, describeReceivers, levelOf } from "@airdust/shared/agentRights";

import { type AccountGroup, nameApp } from "./accountGroups.ts";
import { previewChange } from "./agentAccess.ts";
import type { AccountSummary } from "./workspaceTypes.ts";

type AccountCheck = (account: AccountSummary) => boolean;

/** What an agent may do at most, for the switch at the top of its pane and in the connect window. */
export const LEVEL_CHOICES: ReadonlyArray<{ readonly id: AgentLevel; readonly name: string }> = [
  { id: "read", name: "Read" },
  { id: "draft", name: "Draft" },
  { id: "write", name: "Write" },
];

/** Says as a sentence who gets what an agent sends by itself. */
export function writeReceivers(rights: AgentRights): string {
  const receivers = describeReceivers(rights);
  if (rights.sendPolicy !== "any") return `Only ${receivers}.`;
  return `${receivers.charAt(0).toUpperCase()}${receivers.slice(1)}.`;
}

/** Says in plain words what an agent does with its rights. */
function describeLevel(rights: AgentRights): string {
  const level = levelOf(rights);
  if (level === "read") return "Reads your accounts. It writes and sends nothing.";
  if (level === "draft") return "Reads your accounts and writes messages. You send them.";
  return `Reads your accounts, writes answers and sends them by itself. ${writeReceivers(rights)}`;
}

/** The levels to choose from and what the present one means. Only Read needs nothing to answer in. */
export function offerLevels(rights: AgentRights, accounts: ReadonlyArray<AccountSummary>) {
  const isReachable = (level: AgentLevel) =>
    previewChange(rights, { level }, accounts)[level].length > 0;
  return {
    levels: LEVEL_CHOICES.map((choice) => ({
      ...choice,
      isDisabled: choice.id !== "read" && !isReachable(choice.id),
    })),
    sentence: isReachable("draft")
      ? describeLevel(rights)
      : "Reads your accounts. Draft and Write need an account with mail or chats.",
  };
}

/** Keeps the accounts that fit, and leaves out a group in which none does. */
export function filterGroups(
  groups: ReadonlyArray<AccountGroup>,
  isWanted: AccountCheck,
): ReadonlyArray<AccountGroup> {
  return groups.flatMap((group) => {
    const accounts = group.accounts.filter(isWanted);
    return accounts.length === 0 ? [] : [{ ...group, accounts }];
  });
}

function describeMissing(
  verb: string,
  offered: ReadonlyArray<AccountGroup>,
  isChosen: AccountCheck,
): string | undefined {
  if (offered.every(({ accounts }) => accounts.every(isChosen))) return undefined;
  const chosen = filterGroups(offered, isChosen).length;
  if (chosen === offered.length) return `${verb} some of the apps`;
  return `${verb} ${String(chosen)} of ${String(offered.length)} accounts`;
}

const VERBS = { draft: "Drafts in", write: "Sends from" };

/**
 * Says briefly how rights differ from what their level starts with, which is every account that is
 * switched on and not private, and answers only to people the person knows.
 */
export function describeExceptions(
  rights: AgentRights,
  groups: ReadonlyArray<AccountGroup>,
): string | undefined {
  const answers = rights.sendPolicy === "any" ? "Answers anyone who wrote to you" : undefined;
  const notes = [describeAccounts(rights, groups), answers].filter((note) => note !== undefined);
  return notes.length === 0 ? undefined : notes.join(" · ");
}

function describeAccounts(
  rights: AgentRights,
  groups: ReadonlyArray<AccountGroup>,
): string | undefined {
  const level = levelOf(rights);
  const isRead: AccountCheck = ({ id }) => rights.read.includes(id);
  if (level !== "read") {
    const offered = filterGroups(
      groups,
      (account) => account.enabled && isRead(account) && canAnswerFrom(account.source),
    );
    const missing = describeMissing(VERBS[level], offered, ({ id }) => rights[level].includes(id));
    if (missing !== undefined) return missing;
  }
  const offered = filterGroups(
    groups,
    (account) => account.enabled && (!account.isPersonal || isRead(account)),
  );
  const readsPrivate = groups.some(({ accounts }) =>
    accounts.some((account) => account.isPersonal && isRead(account)),
  );
  const usableIds = new Set<string>(
    groups.flatMap(({ accounts }) => accounts.filter(({ enabled }) => enabled).map(({ id }) => id)),
  );
  const keepsUnused = rights.read.some((id) => !usableIds.has(id));
  return (
    describeMissing("Reads", offered, isRead) ??
    (readsPrivate ? "Reads private accounts too" : undefined) ??
    (keepsUnused ? "Keeps accounts that are switched off or gone" : undefined)
  );
}

/** What a new connection starts with: it reads every account that is switched on and not private. */
export function startReading(accounts: ReadonlyArray<AccountSummary>): AgentRights {
  const usual = accounts.filter(
    ({ id, enabled, isPersonal }) => enabled && !isPersonal && !isPlaceholderAccount(id),
  );
  return { read: usual.map(({ id }) => id), draft: [], write: [], sendPolicy: "known-only" };
}

/** Says what is left out because it is private, unless the person chose it by hand, and names it. */
export function describePrivate(
  rights: AgentRights,
  groups: ReadonlyArray<AccountGroup>,
): { readonly sentence: string | undefined; readonly names: string } {
  const read = new Set(rights.read);
  const left = groups.flatMap(({ name, address, accounts }) => {
    const unread = accounts.filter(({ id, isPersonal }) => isPersonal && !read.has(id));
    return unread.length === accounts.length
      ? [{ name, address }]
      : unread.map((account) => ({ name: `${name} ${nameApp(account)}`, address }));
  });
  return {
    sentence: countPrivate(left.map(({ name }) => name)),
    names: left
      .map(({ name, address }) => (address === undefined ? name : `${name} (${address})`))
      .join(", "),
  };
}

function countPrivate(names: ReadonlyArray<string>): string | undefined {
  const [first, second] = names;
  if (first === undefined) return undefined;
  if (second === undefined) return `${first} is private and stays off`;
  if (names.length === 2) return `${first} and ${second} are private and stay off`;
  return `${String(names.length)} are private and stay off`;
}
