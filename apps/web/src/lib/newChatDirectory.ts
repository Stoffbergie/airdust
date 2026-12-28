import { type KeyboardEvent, useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type {
  AccountSummary,
  NewChatChannelOption,
  NewChatDirectoryView,
  NewChatPersonOption,
} from "@airdust/contracts";
import { isChatSource } from "@airdust/shared/chatSources";

import type { NewChatChoice, NewChatDestination } from "./newChatInput.ts";
import { hasPhone, isWholePhone, listPhones } from "./newChatPhones.ts";
import { foldSearch } from "./newChatSearch.ts";
import { needsCreateConversation } from "./useNewChatSubmit.ts";

/** Whether another WhatsApp account took its place on this Mac, so nothing can be sent there. */
function isReplaced({ source, freshness }: AccountSummary): boolean {
  return source === "whatsapp" && freshness === "reconnect_required";
}

/** Lists the accounts whose chats are still here, but where nothing can be sent. */
export function listReplacedAccountIds(
  accounts: ReadonlyArray<AccountSummary>,
): ReadonlySet<string> {
  return new Set(accounts.filter(isReplaced).map(({ id }) => id));
}

/** Whether there is anyone to write to: a chat, or an account that knows people. */
export function canStartChats(workspace: {
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly channels: ReadonlyArray<{ readonly accountId: string }>;
  readonly directMessages: ReadonlyArray<{ readonly accountId: string }>;
}): boolean {
  const { accounts, channels, directMessages } = workspace;
  const replacedIds = listReplacedAccountIds(accounts);
  const hasAccount = accounts.some(
    ({ id, source, enabled }) =>
      isChatSource(source) && enabled && !id.endsWith(":detected") && !replacedIds.has(id),
  );
  const chats = [...channels, ...directMessages];
  return hasAccount || chats.some(({ accountId }) => !replacedIds.has(accountId));
}

/** Where in Settings somebody without a chat app gets one: at the WhatsApp to sign in to again. */
export function findChatSourceToConnect(
  accounts: ReadonlyArray<AccountSummary>,
): "whatsapp" | "teams" {
  return accounts.some(isReplaced) ? "whatsapp" : "teams";
}

const NOBODY_YET: NewChatDirectoryView = { people: [], channels: [] };

/**
 * Loads everyone a chat can go to. Nobody is offered before that, because only the daemon can tell
 * people with the same name apart.
 */
export function useNewChatDirectory(): {
  readonly directory: NewChatDirectoryView;
  readonly isLoaded: boolean;
  readonly loadFailed: boolean;
} {
  const [loaded, setLoaded] = useState<NewChatDirectoryView | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    void callDaemonRpc<NewChatDirectoryView>("chat.listNewChatOptions", {})
      .then((result) => {
        if (alive) {
          setLoaded(result);
          setLoadFailed(false);
        }
      })
      .catch(() => {
        if (alive) setLoadFailed(true);
      });
    return () => {
      alive = false;
    };
  }, []);
  return { directory: loaded ?? NOBODY_YET, isLoaded: loaded !== null, loadFailed };
}

function findSameConversation(
  directory: NewChatDirectoryView,
  people: ReadonlyArray<NewChatPersonOption>,
  accountId: string,
): NewChatChannelOption | undefined {
  const targetIds = new Set(
    people
      .map((person) => person.targets.find((t) => t.accountId === accountId)?.personId)
      .filter((id): id is string => id !== undefined),
  );
  if (targetIds.size !== people.length || targetIds.size < 2) return undefined;
  const matches = directory.channels.filter(
    (ch) =>
      ch.accountId === accountId &&
      ch.memberPersonIds.length === targetIds.size &&
      ch.memberPersonIds.every((id) => targetIds.has(id)),
  );
  const isUnclear = matches.length > 1 && matches[0]?.source === "whatsapp";
  return isUnclear ? undefined : (matches.find((ch) => ch.isGroup) ?? matches[0]);
}

/** Picks a fallback choice only for non-channel rows or a single exact channel match. */
export function resolveFallbackChoice(
  prompt: string,
  visibleChoices: ReadonlyArray<NewChatChoice>,
  highlighted: NewChatChoice | undefined,
): NewChatChoice | undefined {
  const trimmed = prompt.trim();
  if (trimmed.length === 0 || highlighted === undefined) return undefined;
  if (highlighted.kind !== "channel") return highlighted;
  if (visibleChoices.length !== 1) return undefined;
  const query = trimmed.replace(/^#/, "").trim();
  if (query.length === 0) return undefined;
  const foldedQuery = foldSearch(query);
  const foldedName = foldSearch(highlighted.channel.name);
  if (!foldedQuery.startsWith(foldedName)) return undefined;
  const afterName = foldedQuery.slice(foldedName.length);
  return afterName.length === 0 || /^[\s,:]/.test(afterName) ? highlighted : undefined;
}

/** Resolves which account, conversation, or existing channel/group matches the current picks. */
export function resolveNewChatDestination(
  directory: NewChatDirectoryView,
  picks: ReadonlyArray<NewChatChoice>,
  highlighted: NewChatChoice | undefined,
  chosenAccountId: string | null,
): NewChatDestination {
  const fallback = highlighted !== undefined ? [highlighted] : [];
  const who = picks.length > 0 ? picks : fallback;
  if (who.length === 0) return { kind: "none" };
  const [first] = who;
  if (first?.kind === "channel") return { kind: "channel", channel: first.channel };
  const people = who
    .filter(
      (item): item is Extract<NewChatChoice, { readonly kind: "person" }> => item.kind === "person",
    )
    .map((item) => item.person);
  const [lead, ...others] = people;
  if (lead === undefined) return { kind: "none" };
  const needsPersonId = people.length >= 2;
  const commonAccounts = lead.targets.filter(
    (target) =>
      (!needsPersonId || target.personId !== undefined) &&
      others.every((other) =>
        other.targets.some(
          (t) => t.accountId === target.accountId && (!needsPersonId || t.personId !== undefined),
        ),
      ),
  );
  if (commonAccounts.length === 0) return { kind: "mismatch" };
  const selectedAccount =
    commonAccounts.find((t) => t.accountId === chosenAccountId) ?? commonAccounts[0];
  if (selectedAccount === undefined) return { kind: "mismatch" };
  const sameConversation =
    people.length >= 2
      ? findSameConversation(directory, people, selectedAccount.accountId)
      : undefined;
  return {
    kind: "people",
    people,
    accountOptions: commonAccounts,
    selectedAccount,
    sameConversation,
  };
}

function describeLoading(isLoaded: boolean, loadFailed: boolean): string | null {
  if (isLoaded) return null;
  return loadFailed ? "Could not load people. Reopen to try again." : "Loading people…";
}

/** Computes submission readiness, workspace choices, and blocking notices for New chat. */
export function describeNewChatStatus(args: {
  readonly destination: NewChatDestination;
  readonly filter: string;
  readonly hasPendingJoin: boolean;
  readonly isLoaded: boolean;
  readonly loadFailed: boolean;
  readonly allowSend: boolean;
}) {
  const { destination, filter, hasPendingJoin, isLoaded, loadFailed, allowSend } = args;
  const needsCreate = needsCreateConversation(destination);
  const directoryNotice = describeLoading(isLoaded, loadFailed);
  if (destination.kind !== "people") {
    return {
      needsCreate,
      isBlocked: false,
      directoryNotice,
      viaOptions: [],
      activeAccountId: null,
      canSubmit: destination.kind === "channel" && (allowSend || !needsCreate),
    };
  }
  const isBlocked = filter.length > 0 || hasPendingJoin;
  return {
    needsCreate,
    isBlocked,
    directoryNotice,
    viaOptions: destination.accountOptions.length >= 2 ? destination.accountOptions : [],
    activeAccountId: destination.selectedAccount.accountId,
    canSubmit: !isBlocked && (allowSend || !needsCreate),
  };
}

/** Tells people with the same name apart. */
export function describeNamesake(person: NewChatPersonOption): string {
  const workspaces = person.targets.map(({ workspaceName }) => workspaceName);
  const parts = new Set([person.email ?? "", ...listPhones(person), ...workspaces]);
  return [...parts].filter((part) => part !== "").join(" · ");
}

/** Human-readable status shown at the right of a person row when unchecked. */
export function describeNewChatPresence(person: NewChatPersonOption): string {
  switch (person.presence) {
    case "online":
      return "Online";
    case "idle":
      return "Away";
    case "busy":
      return "Busy";
    case "meeting":
      return "In a meeting";
    case "offline":
      return "Offline";
    case "unknown":
      if (person.targets.length !== 1) return "";
      return [...listPhones(person), person.targets[0]?.workspaceName ?? ""].join(" · ");
  }
}

/** Whether a typed number fits several people, so that only the person can say who is meant. */
function isUnclearNumber(choices: ReadonlyArray<NewChatChoice>, filter: string): boolean {
  const people = choices.flatMap((choice) => (choice.kind === "person" ? [choice.person] : []));
  if (people.some((person) => isWholePhone(person, filter))) return false;
  return people.filter((person) => hasPhone(person, filter)).length > 1;
}

/**
 * Finds the active highlighted index in the visible listbox, defaulting to the first item. There is
 * none while a typed number fits several people.
 */
export function findActiveIndex(
  choices: ReadonlyArray<NewChatChoice>,
  activeKey: string | null,
  filter: string,
): number {
  if (choices.length === 0) return -1;
  const found = choices.findIndex((choice) => choice.key === activeKey);
  if (found >= 0) return found;
  return isUnclearNumber(choices, filter) ? -1 : 0;
}

/** Handles ArrowDown/ArrowUp wraparound navigation in the New chat prompt input. */
export function handleArrowStep(
  event: KeyboardEvent<HTMLInputElement>,
  choices: ReadonlyArray<NewChatChoice>,
  activeIndex: number,
  setActiveKey: (key: string | null) => void,
): boolean {
  if ((event.key !== "ArrowDown" && event.key !== "ArrowUp") || choices.length === 0) return false;
  event.preventDefault();
  const delta = event.key === "ArrowDown" ? 1 : -1;
  const from = activeIndex < 0 && delta < 0 ? 0 : activeIndex;
  const next = (from + delta + choices.length) % choices.length;
  setActiveKey(choices[next]?.key ?? null);
  return true;
}

/** Returns true when Tab or ArrowRight should accept inline ghost completion at the end of input. */
export function wantsGhostAccept(
  event: KeyboardEvent<HTMLInputElement>,
  ghost: string,
  cursorAtEnd: boolean,
): boolean {
  const isAcceptKey = (event.key === "Tab" && !event.shiftKey) || event.key === "ArrowRight";
  return isAcceptKey && ghost.length > 0 && cursorAtEnd;
}
