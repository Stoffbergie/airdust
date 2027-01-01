import type {
  AvatarTint,
  ChatSourceId,
  NewChatChannelOption,
  NewChatDirectoryView,
  NewChatPersonOption,
} from "@airdust/contracts";
import { CHAT_SOURCE_NAMES } from "@airdust/shared/accounts/chatSources";
import { buildSenderVisual } from "@airdust/shared/people/senderVisual";

import type { ContactSuggestionView } from "../../../workspace/workspaceTypes.ts";

/** A chat account somebody can be reached in. */
export interface ChatWay {
  readonly kind: "chat";
  readonly key: string;
  readonly source: ChatSourceId;
  readonly workspaceName: string;
  readonly personId?: string | undefined;
  /** The chat that is there already. */
  readonly chatId?: string | undefined;
  readonly lastAtMs: number;
}

interface MailWay {
  readonly kind: "mail";
  readonly key: "mail";
  readonly email: string;
  readonly lastAtMs: number;
}

/** One way a message can get to somebody. */
export type Way = ChatWay | MailWay;

/** A person, a group chat or a channel that a new message can go to. */
export interface Recipient {
  readonly key: string;
  readonly kind: "person" | "group" | "channel";
  readonly name: string;
  readonly initials: string;
  readonly tint: AvatarTint;
  readonly avatarUrl?: string | undefined;
  readonly ways: ReadonlyArray<Way>;
  /** Who is in a group chat or channel, by their ids in its account. */
  readonly memberIds: ReadonlyArray<string>;
  /** Text typed as an address that is not one. */
  readonly isWrong?: boolean | undefined;
}

export function nameWay(way: Way): string {
  return way.kind === "mail" ? "Mail" : CHAT_SOURCE_NAMES[way.source];
}

export function emailOf({ ways }: Recipient): string | undefined {
  return ways.find((way) => way.kind === "mail")?.email;
}

/** The way somebody was last in touch by. The first one listed when they never were. */
export function lastWayOf(ways: ReadonlyArray<Way>): Way | undefined {
  return ways.toSorted((a, b) => b.lastAtMs - a.lastAtMs)[0];
}

export function lastAtOf({ ways }: Recipient): number {
  return Math.max(0, ...ways.map(({ lastAtMs }) => lastAtMs));
}

export function toMailRecipient(
  { name, email }: { readonly name: string; readonly email: string },
  lastAtMs = 0,
): Recipient {
  const shownName = name === "" ? email : name;
  return {
    key: `mail:${email.toLowerCase()}`,
    kind: "person",
    name: shownName,
    ...buildSenderVisual(shownName),
    ways: [{ kind: "mail", key: "mail", email, lastAtMs }],
    memberIds: [],
  };
}

function toChatWays({ targets }: NewChatPersonOption): ReadonlyArray<ChatWay> {
  return targets.map(({ accountId, source, workspaceName, personId, dmId, lastAtMs }) => ({
    kind: "chat",
    key: accountId,
    source,
    workspaceName,
    personId,
    chatId: dmId,
    lastAtMs,
  }));
}

function toChannelRecipient(channel: NewChatChannelOption): Recipient {
  const { id, accountId, source, workspaceName, name, isGroup, lastAtMs } = channel;
  return {
    key: `chat:${id}`,
    kind: isGroup ? "group" : "channel",
    name,
    ...buildSenderVisual(name),
    ways: [{ kind: "chat", key: accountId, source, workspaceName, chatId: id, lastAtMs }],
    memberIds: channel.memberPersonIds,
  };
}

/** Keeps the entries whose key only one of them has. */
function indexUnique<T>(
  entries: ReadonlyArray<T>,
  keyOf: (entry: T) => string,
): ReadonlyMap<string, T> {
  const byKey = Map.groupBy(entries, keyOf);
  return new Map(
    [...byKey].flatMap(([key, [first, ...others]]) =>
      key !== "" && first !== undefined && others.length === 0 ? [[key, first] as const] : [],
    ),
  );
}

/** A first name alone says too little to take two people for one. */
function toFullNameKey(name: string): string {
  const key = name.trim().toLowerCase();
  return key.includes(" ") ? key : "";
}

/** WhatsApp only knows a number, so nobody there is taken for a colleague by name. */
function canMatchByName({ email, targets }: NewChatPersonOption): boolean {
  return email === undefined && targets.every(({ source }) => source !== "whatsapp");
}

/** Lists everyone a new message can go to, each with all the ways to reach them. */
export function listRecipients(options: {
  readonly directory: NewChatDirectoryView;
  readonly contacts: ReadonlyArray<ContactSuggestionView>;
  readonly hasMail: boolean;
}): ReadonlyArray<Recipient> {
  const { directory } = options;
  const contacts = options.hasMail ? options.contacts : [];
  const mailedAt = new Map(directory.mailed.map(({ email, lastAtMs }) => [email, lastAtMs]));
  const contactsByName = indexUnique(contacts, ({ name }) => toFullNameKey(name));
  const peopleByName = indexUnique(directory.people, ({ name }) => toFullNameKey(name));
  const emailFor = (person: NewChatPersonOption): string | undefined => {
    if (!options.hasMail) return undefined;
    if (person.email !== undefined) return person.email;
    const nameKey = toFullNameKey(person.name);
    const isOnlyOne = peopleByName.has(nameKey) && canMatchByName(person);
    return isOnlyOne ? contactsByName.get(nameKey)?.email : undefined;
  };
  const taken = new Set<string>();
  const people = directory.people.map((person): Recipient => {
    const email = emailFor(person)?.toLowerCase();
    if (email !== undefined) taken.add(email);
    const mailWays: ReadonlyArray<Way> =
      email === undefined
        ? []
        : [{ kind: "mail", key: "mail", email, lastAtMs: mailedAt.get(email) ?? 0 }];
    return {
      key: `person:${person.id}`,
      kind: "person",
      name: person.name,
      initials: person.initials,
      tint: person.tint,
      avatarUrl: person.avatarUrl,
      ways: [...toChatWays(person), ...mailWays],
      memberIds: [],
    };
  });
  const mailOnly = contacts
    .filter(({ email }) => !taken.has(email.toLowerCase()))
    .map(({ name, email, initials, tint, avatarUrl }) => ({
      ...toMailRecipient({ name, email }, mailedAt.get(email.toLowerCase())),
      initials,
      tint,
      avatarUrl,
    }));
  for (const { email } of contacts) taken.add(email.toLowerCase());
  const onlyWrittenTo = directory.mailed
    .filter(({ email }) => options.hasMail && !taken.has(email))
    .map((person) => toMailRecipient(person, person.lastAtMs));
  const channels = directory.channels.map(toChannelRecipient);
  return [...people, ...mailOnly, ...onlyWrittenTo, ...channels];
}

function isSameWay(a: Way, b: Way): boolean {
  if (a.kind === "mail" || b.kind === "mail") {
    return (
      a.kind === "mail" && b.kind === "mail" && a.email.toLowerCase() === b.email.toLowerCase()
    );
  }
  if (a.key !== b.key) return false;
  if (a.personId === undefined || b.personId === undefined) return a.chatId === b.chatId;
  return a.personId === b.personId;
}

export function isSameRecipient(a: Recipient, b: Recipient): boolean {
  return a.ways.some((way) => b.ways.some((other) => isSameWay(way, other)));
}

/** Finds the group chat of an account that has exactly these people in it. */
export function findGroupOf(
  everyone: ReadonlyArray<Recipient>,
  people: ReadonlyArray<Recipient>,
  accountId: string,
): Recipient | undefined {
  const ids = new Set(people.map((person) => findChatWay(person, accountId)?.personId));
  const matches = everyone.filter(
    ({ kind, ways, memberIds }) =>
      kind === "group" &&
      ways[0]?.key === accountId &&
      memberIds.length === ids.size &&
      memberIds.every((id) => ids.has(id)),
  );
  return matches.length === 1 ? matches[0] : undefined;
}

export function findChatWay({ ways }: Recipient, accountId: string): ChatWay | undefined {
  return ways.find((way) => way.kind === "chat" && way.key === accountId) as ChatWay | undefined;
}

/**
 * Lists the ways that reach all of these people in one message. WhatsApp cannot start a group from
 * here, so it only counts when they have one.
 */
export function listSharedWays(
  everyone: ReadonlyArray<Recipient>,
  people: ReadonlyArray<Recipient>,
): ReadonlyArray<Way> {
  const [first, ...others] = people;
  if (first === undefined || others.length === 0) return first?.ways ?? [];
  if (people.some(({ kind }) => kind !== "person")) return [];
  return first.ways.filter((way) => {
    if (way.kind === "mail") return others.every((other) => emailOf(other) !== undefined);
    const areKnown = people.every((person) => findChatWay(person, way.key)?.personId !== undefined);
    if (!areKnown) return false;
    return way.source !== "whatsapp" || findGroupOf(everyone, people, way.key) !== undefined;
  });
}
