import type { DatabaseSync } from "node:sqlite";

import type { ChatMembersView, ChatMessageView, ChatSeenView } from "@airdust/contracts";

import { toPersonKey } from "../../../people/store/personPictures.ts";
import { queryChatMembers } from "../people/ChatMembersQuery.ts";
import { type ChatClock, formatChatSince } from "./chatTimeLabels.ts";
import { readSeen, type SeenUpTo } from "./seenUpTo.ts";

/** In a larger group nobody goes through the names, and Teams does not tell there. */
const MOST_READERS = 20;

type Member = ChatMembersView["members"][number];

/** Lists who else is in a chat, or nothing when not all of them are known or there are too many. */
function listReaders(
  db: DatabaseSync,
  channelId: string,
  clock: ChatClock,
): ReadonlyArray<Member> | undefined {
  const known = queryChatMembers(db, channelId, clock);
  if (known === undefined || !known.isRead || known.members.length < known.total) return undefined;
  const others = known.members.filter(({ isSelf }) => !isSelf);
  return others.length > 0 && others.length <= MOST_READERS ? others : undefined;
}

type ReaderView = ChatSeenView["by"][number];

function describeReader({ id, name, initials, tint, avatarUrl }: Member): ReaderView {
  return { id, name, initials, tint, avatarUrl };
}

/**
 * Tells when somebody saw a message. Only the last time they read in the chat is known, which says
 * nothing about this message once they read a later one.
 */
function findSeenAtMs(
  seen: SeenUpTo | undefined,
  message: ChatMessageView,
  messages: ReadonlyArray<ChatMessageView>,
): number | undefined {
  if (seen?.atMs === undefined || seen.atMs < message.createdAt) return undefined;
  const hasReadLater = messages.some(
    ({ createdAt }) => createdAt > message.createdAt && createdAt <= seen.upToMs,
  );
  return hasReadLater ? undefined : seen.atMs;
}

/** Lists the own messages a mark can stand on. An answer of the other person says it already. */
function listMarkable(
  messages: ReadonlyArray<ChatMessageView>,
  isWithOnePerson: boolean,
): ReadonlyArray<ChatMessageView> {
  const answeredAt = isWithOnePerson ? messages.findLastIndex(({ isSelf }) => !isSelf) : -1;
  return messages
    .slice(answeredAt + 1)
    .filter(({ isSelf, isDeleted, delivery }) => isSelf && !isDeleted && delivery === undefined);
}

interface SeenState {
  readonly readers: ReadonlyArray<Member>;
  readonly markable: ReadonlyArray<ChatMessageView>;
  readonly findSeen: (reader: Member) => SeenUpTo | undefined;
  readonly hasSeen: (reader: Member, message: ChatMessageView) => boolean;
}

/** Puts together who can have seen what, or nothing where that is not told. */
function readSeenState(
  db: DatabaseSync,
  channelId: string,
  messages: ReadonlyArray<ChatMessageView>,
  clock: ChatClock,
): SeenState | undefined {
  const seen = readSeen(channelId);
  const readers = seen && listReaders(db, channelId, clock);
  if (readers === undefined) return undefined;
  const seenByPerson = new Map(seen?.map((entry) => [toPersonKey(entry.personId), entry]));
  const findSeen = ({ id }: Member) => seenByPerson.get(id);
  const hasSeen = (reader: Member, { createdAt }: ChatMessageView) =>
    (findSeen(reader)?.upToMs ?? 0) >= createdAt;
  return { readers, markable: listMarkable(messages, readers.length === 1), findSeen, hasSeen };
}

/** Whether somebody can still see the newest own message, or whether nobody could be asked yet. */
export function canSeenChange(
  db: DatabaseSync,
  channelId: string,
  messages: ReadonlyArray<ChatMessageView>,
  clock: ChatClock,
): boolean {
  if (readSeen(channelId) === undefined) return true;
  const state = readSeenState(db, channelId, messages, clock);
  const newest = state?.markable.at(-1);
  if (state === undefined || newest === undefined) return false;
  return state.readers.some((reader) => !state.hasSeen(reader, newest));
}

/**
 * Marks the last own message somebody saw, and the newest one when nobody saw that yet. Nothing is
 * marked where Teams or WhatsApp did not tell.
 */
export function withSeen(
  db: DatabaseSync,
  channelId: string,
  messages: Array<ChatMessageView>,
  clock: ChatClock,
): Array<ChatMessageView> {
  const state = readSeenState(db, channelId, messages, clock);
  if (state === undefined) return messages;
  const { readers, markable, findSeen, hasSeen } = state;
  const newest = markable.at(-1);
  const lastSeen = markable.findLast((message) => readers.some((one) => hasSeen(one, message)));
  return messages.map((message) => {
    if (message !== newest && message !== lastSeen) return message;
    const describeWithTime = (one: Member) => {
      const atMs = findSeenAtMs(findSeen(one), message, messages);
      return {
        ...describeReader(one),
        seenAt: atMs === undefined ? undefined : formatChatSince(atMs, clock),
      };
    };
    return {
      ...message,
      seen: {
        by: readers.filter((one) => hasSeen(one, message)).map(describeWithTime),
        others: readers.filter((one) => !hasSeen(one, message)).map(describeReader),
      },
    };
  });
}
