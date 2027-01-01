import type { ChatGroupView } from "@airdust/contracts";

import type { StoreDb } from "../../../store/StoreDb.ts";
import { toPersonKey } from "../../people/store/personPictures.ts";
import type { ReachableChatConversation } from "../list/chatOpenedConversations.ts";
import { findUsableConversation } from "../reading/chatReading.ts";
import type { ChatClock } from "../store/messages/chatTimeLabels.ts";
import { queryKnownPeople } from "../store/people/ChatMembersQuery.ts";
import type { ChatGroupFacts } from "../sync/chatDriver.ts";
import { noteChatProblem } from "../sync/chatReach.ts";
import { readPeople } from "./chatPeople.ts";
import { refreshPersonPicture } from "./chatPeoplePictures.ts";

const PEOPLE_SHOWN = 8;

interface MentionedGroup {
  readonly containerId: string;
  readonly messageId: string;
  readonly handle: string;
  /** Has the names of all people in it looked up, and not only of those a card shows. */
  readonly isForList: boolean;
  readonly clock: ChatClock;
}

/** Lists who is known: people with a picture first, as those are the ones the reader knows. */
function listPeople(
  store: StoreDb,
  accountId: string,
  personKeys: ReadonlyArray<string>,
  clock: ChatClock,
) {
  const people = queryKnownPeople(store.db, accountId, personKeys, clock);
  const named = people.filter(({ name }) => name.length > 0);
  const withPicture = named.filter(({ avatarUrl }) => avatarUrl !== undefined);
  const others = named.filter(({ avatarUrl }) => avatarUrl === undefined);
  return [...withPicture, ...others];
}

/** Looks up a few more people when too few are known to fill the card, and missing pictures. */
async function readShownPeople(
  store: StoreDb,
  conversation: ReachableChatConversation,
  {
    containerId,
    isForList,
    personKeys,
    clock,
  }: Pick<MentionedGroup, "containerId" | "isForList" | "clock"> & {
    readonly personKeys: ReadonlyArray<string>;
  },
): Promise<void> {
  const { driver, listed } = conversation;
  const known = listPeople(store, driver.accountId, personKeys, clock);
  const knownKeys = new Set(known.map(({ id }) => id));
  const unknownKeys = personKeys.filter((key) => !knownKeys.has(key));
  const personIds = isForList
    ? unknownKeys
    : unknownKeys.slice(0, Math.max(0, PEOPLE_SHOWN - known.length));
  if (personIds.length > 0) {
    await readPeople(store, conversation, {
      containerId,
      personIds,
      shownIn: "list",
      onChanged: () => undefined,
    });
  }
  const teamId = listed.workspaceTeamId;
  const withoutPicture = listPeople(store, driver.accountId, personKeys, clock)
    .slice(0, PEOPLE_SHOWN)
    .filter(({ avatarUrl }) => avatarUrl === undefined);
  await Promise.all(
    withoutPicture.map(({ id }) => refreshPersonPicture(store, driver, { personId: id, teamId })),
  );
}

function describeGroup(
  store: StoreDb,
  accountId: string,
  group: ChatGroupFacts & { readonly personKeys: ReadonlyArray<string> },
  { isForList, clock }: Pick<MentionedGroup, "isForList" | "clock">,
): ChatGroupView {
  const { personKeys } = group;
  const people = listPeople(store, accountId, personKeys, clock);
  return {
    name: group.name || `@${group.handle}`,
    ...(group.description.length > 0 && { description: group.description }),
    total: personKeys.length,
    people: isForList ? people : people.slice(0, PEOPLE_SHOWN),
  };
}

/** Reads who is in a group that a message mentions, or nothing when the provider does not say. */
export async function openChatGroup(
  store: StoreDb,
  mentioned: MentionedGroup,
): Promise<ChatGroupView | undefined> {
  const { containerId, messageId, handle, isForList, clock } = mentioned;
  const conversation = findUsableConversation(containerId, store);
  if (conversation === undefined) return undefined;
  const { driver, listed } = conversation;
  try {
    const { workspaceTeamId } = listed;
    const group = await driver.fetchMentionedGroup?.({ handle, messageId, workspaceTeamId });
    if (group === undefined) return undefined;
    const personKeys = group.personIds.map(toPersonKey);
    await readShownPeople(store, conversation, { containerId, isForList, personKeys, clock }).catch(
      (err: unknown) => noteChatProblem(driver.accountId, err),
    );
    return describeGroup(store, driver.accountId, { ...group, personKeys }, mentioned);
  } catch (err) {
    noteChatProblem(driver.accountId, err);
    return undefined;
  }
}
