import { asRecord, asString } from "../../../formats/jsonValue.ts";
import { fetchTeamsMemberIds, fetchTeamsPeople } from "../people/teamsPeople.ts";
import { requestTeams, type TeamsApiDeps, type TeamsAuthSession } from "../teamsApi.ts";
import { type FileReceiver, OneDriveError } from "./oneDrive.ts";

const SELF_CHAT_ID = "48:notes";
const CHANNEL_ID = /@thread\.(?:tacv2|skype)$/;
/** The other ending is also one of older group chats. */
const ONLY_CHANNEL_ID = /@thread\.tacv2$/;
const COMPANY_PERSON = "8:orgid:";
const TEAM_CLAIM = "c:0o.c|federateddirectoryclaimprovider|";

function refuseSharing(): OneDriveError {
  return new OneDriveError({ operation: "sharing", problem: "not_shared" });
}

/**
 * A private or shared channel has its own members, so its team is not who should get the file. A
 * channel only counts as one for the whole team when Teams says so.
 */
async function findTeam(
  session: TeamsAuthSession,
  conversationId: string,
  deps?: TeamsApiDeps,
): Promise<FileReceiver | undefined> {
  const url = `${session.chatService}/v1/threads/${encodeURIComponent(conversationId)}?view=msnp24Equivalent`;
  const response = await requestTeams(session, { operation: "channel", url }, deps);
  const properties = asRecord(asRecord(await response.json())["properties"]);
  const threadType = asString(properties["threadType"]);
  const isChannel = threadType === "space" || threadType === "topic";
  if (!isChannel && !ONLY_CHANNEL_ID.test(conversationId)) return undefined;
  const spaceType = asString(properties["spaceType"]).toLowerCase();
  const isForWholeTeam =
    threadType === "space"
      ? spaceType === "standard"
      : asString(properties["privacy"]).toLowerCase() === "public";
  const groupId = asString(properties["groupId"]).toLowerCase();
  if (!isForWholeTeam || groupId.length === 0) throw refuseSharing();
  return { key: `${TEAM_CLAIM}${groupId}`, knownAs: [groupId] };
}

async function findMembers(
  session: TeamsAuthSession,
  conversationId: string,
  deps?: TeamsApiDeps,
): Promise<ReadonlyArray<FileReceiver>> {
  const { personIds, isComplete } = await fetchTeamsMemberIds(session, conversationId, deps);
  const ownId = session.selfMri.toLowerCase();
  const others = personIds.filter((id) => id !== ownId);
  if (!isComplete || others.length === 0) throw refuseSharing();
  const emails = new Map<string, string>();
  const noteEmails: Parameters<typeof fetchTeamsPeople>[2] = (people) => {
    for (const { personId, email } of people) emails.set(personId, email.toLowerCase());
  };
  await fetchTeamsPeople(session, others, noteEmails, deps);
  return others.map((id) => {
    const email = emails.get(id) ?? "";
    if (!id.startsWith(COMPANY_PERSON) || email.length === 0) throw refuseSharing();
    return { key: email, knownAs: [id.slice(COMPANY_PERSON.length), email] };
  });
}

/** Finds who is in a conversation, so that a file is shared with them and with nobody else. */
export async function findFileReceivers(
  session: TeamsAuthSession,
  conversationId: string,
  deps?: TeamsApiDeps,
): Promise<ReadonlyArray<FileReceiver>> {
  if (conversationId === SELF_CHAT_ID) {
    const email = session.upn.toLowerCase();
    return [{ key: email, knownAs: [session.oid.toLowerCase(), email] }];
  }
  if (CHANNEL_ID.test(conversationId)) {
    const team = await findTeam(session, conversationId, deps);
    if (team !== undefined) return [team];
  }
  return findMembers(session, conversationId, deps);
}
