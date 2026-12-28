import type { ChatGroupView } from "@airdust/contracts";

import { queryKnownPeople } from "../store/ChatMembersQuery.ts";
import { toPersonKey } from "../store/personPictures.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { ChatGroupFacts } from "./chatDriver.ts";
import type { ReachableChatConversation } from "./chatOpenedConversations.ts";
import { readPeople } from "./chatPeople.ts";
import { refreshPersonPicture } from "./chatPeoplePictures.ts";
import { noteChatProblem } from "./chatReach.ts";
import { findUsableConversation } from "./chatReading.ts";

const PEOPLE_SHOWN = 8;

interface MentionedGroup {
  readonly containerId: string;
  readonly messageId: string;
  readonly handle: string;
}

/** Picks who is shown: people with a picture first, as those are the ones the reader knows. */
function pickPeople(store: StoreDb, accountId: string, personKeys: ReadonlyArray<string>) {
  const people = queryKnownPeople(store.db, accountId, personKeys);
  const withPicture = people.filter(({ avatarUrl }) => avatarUrl !== undefined);
  const others = people.filter(({ avatarUrl }) => avatarUrl === undefined);
  return [...withPicture, ...others].slice(0, PEOPLE_SHOWN);
}

/** Looks up a few more people when too few of the group are known to fill the card. */
async function readUnknownPeople(
  store: StoreDb,
  conversation: ReachableChatConversation,
  {
    containerId,
    personKeys,
  }: Pick<MentionedGroup, "containerId"> & {
    readonly personKeys: ReadonlyArray<string>;
  },
): Promise<void> {
  const { driver, listed } = conversation;
  const known = pickPeople(store, driver.accountId, personKeys);
  const knownKeys = new Set(known.map(({ id }) => id));
  const personIds = personKeys
    .filter((key) => !knownKeys.has(key))
    .slice(0, PEOPLE_SHOWN - known.length);
  if (personIds.length === 0) return;
  await readPeople(store, conversation, {
    containerId,
    personIds,
    shownIn: "list",
    onChanged: () => undefined,
  });
  const teamId = listed.workspaceTeamId;
  await Promise.all(
    personIds.map((personId) => refreshPersonPicture(store, driver, { personId, teamId })),
  );
}

function describeGroup(
  store: StoreDb,
  accountId: string,
  group: ChatGroupFacts,
  personKeys: ReadonlyArray<string>,
): ChatGroupView {
  return {
    name: group.name || `@${group.handle}`,
    ...(group.description.length > 0 && { description: group.description }),
    total: personKeys.length,
    people: pickPeople(store, accountId, personKeys),
  };
}

/** Reads who is in a group that a message mentions, or nothing when the provider does not say. */
export async function openChatGroup(
  store: StoreDb,
  mentioned: MentionedGroup,
): Promise<ChatGroupView | undefined> {
  const { containerId, messageId, handle } = mentioned;
  const conversation = findUsableConversation(containerId, store);
  if (conversation === undefined) return undefined;
  const { driver, listed } = conversation;
  try {
    const { workspaceTeamId } = listed;
    const group = await driver.fetchMentionedGroup?.({ handle, messageId, workspaceTeamId });
    if (group === undefined) return undefined;
    const personKeys = group.personIds.map(toPersonKey);
    await readUnknownPeople(store, conversation, { containerId, personKeys }).catch(
      (err: unknown) => noteChatProblem(driver.accountId, err),
    );
    return describeGroup(store, driver.accountId, group, personKeys);
  } catch (err) {
    noteChatProblem(driver.accountId, err);
    return undefined;
  }
}
