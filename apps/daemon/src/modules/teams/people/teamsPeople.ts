// @effect-diagnostics globalDate:off
import { asRecord, asString } from "../../../formats/jsonValue.ts";
import type { ChatMemberIds, ChatPersonFacts, PeopleQuestion } from "../../chat/sync/chatDriver.ts";
import { classifyChatProblem } from "../../chat/sync/chatProblem.ts";
import { requestTeams, type TeamsApiDeps, type TeamsAuthSession } from "../teamsApi.ts";

const MAX_PEOPLE_PER_LOOKUP = 200;
const ASK_AGAIN_AFTER_MS = 10 * 60_000;

const SAME_ORGANISATION_PATH =
  "/beta/users/fetchShortProfile?isMailAddress=false&canBeSmtpAddress=false&enableGuest=true&includeIBBarredUsers=true&includeDisabledAccounts=true&skypeTeamsInfo=true";
const OTHER_ORGANISATIONS_PATH = "/beta/users/fetchFederated";

const knownNames = new Map<string, string>();
const askedAtMs = new Map<string, number>();
/** People Teams said it does not know. */
const unknownPeople = new Set<string>();

function personKey(tenantId: string, mri: string): string {
  return `${tenantId}:${mri.toLowerCase()}`;
}

/** Reads the name of a person looked up before. */
export function readTeamsPersonName(tenantId: string, mri: string): string | undefined {
  return knownNames.get(personKey(tenantId, mri));
}

/** Whether Teams still has to say who this is. */
export function isTeamsPersonAwaited(tenantId: string, mri: string): boolean {
  const key = personKey(tenantId, mri);
  return !knownNames.has(key) && !unknownPeople.has(key);
}

/** People from outside the organisation have a sign-in name that is not an address. */
function readEmail(person: Record<string, unknown>): string {
  const candidates = [person["mail"], person["email"], person["userPrincipalName"]].map(asString);
  return candidates.find((value) => value.includes("@") && !value.includes("#EXT#")) ?? "";
}

async function lookUp(
  session: TeamsAuthSession,
  path: string,
  mris: ReadonlyArray<string>,
  deps?: TeamsApiDeps,
): Promise<ReadonlyArray<ChatPersonFacts>> {
  const url = `${session.middleTier}${path}`;
  const request = { operation: "people lookup", url, method: "POST", body: mris } as const;
  const response = await requestTeams(session, { ...request, signIn: "people" }, deps);
  const data: unknown = await response.json();
  const people = Array.isArray(data) ? data : asRecord(data)["value"];
  const facts = (Array.isArray(people) ? people.map(asRecord) : [])
    .map((person) => {
      const personId = asString(person["mri"]).toLowerCase();
      return {
        personId,
        name: asString(person["displayName"]).trim(),
        role: asString(person["jobTitle"]).trim(),
        email: readEmail(person),
        isBot: personId.startsWith("28:"),
      };
    })
    .filter(({ name }) => name.length > 0);
  for (const { personId, name } of facts) {
    knownNames.set(personKey(session.tenantId, personId), name);
  }
  return facts;
}

/** Reads who people are, first in the tenant itself and then in other organisations. */
export async function fetchTeamsPeople(
  session: TeamsAuthSession,
  mris: ReadonlyArray<string>,
  onFound: PeopleQuestion["onFound"],
  deps?: TeamsApiDeps,
): Promise<void> {
  for (let start = 0; start < mris.length; start += MAX_PEOPLE_PER_LOOKUP) {
    let wanted = mris.slice(start, start + MAX_PEOPLE_PER_LOOKUP);
    for (const path of [SAME_ORGANISATION_PATH, OTHER_ORGANISATIONS_PATH]) {
      if (wanted.length === 0) break;
      const people = await lookUp(session, path, wanted, deps).catch((err: unknown) => {
        if (classifyChatProblem(err) === "refused") return [];
        throw err;
      });
      onFound(people);
      const found = new Set(people.map(({ personId }) => personId));
      wanted = wanted.filter((mri) => !found.has(mri.toLowerCase()));
    }
  }
}

/** Lists who is in a Teams conversation, leaving out bots. */
export async function fetchTeamsMemberIds(
  session: TeamsAuthSession,
  conversationId: string,
  deps?: TeamsApiDeps,
): Promise<ChatMemberIds> {
  const url = `${session.chatService}/v1/threads/${encodeURIComponent(conversationId)}?view=msnp24Equivalent`;
  const response = await requestTeams(session, { operation: "members", url }, deps);
  const { members } = asRecord(await response.json());
  const personIds = (Array.isArray(members) ? members.map(asRecord) : [])
    .map((member) => asString(member["id"]).toLowerCase())
    .filter((id) => id.startsWith("8:"));
  return { personIds, isComplete: Array.isArray(members) };
}

/**
 * Looks up the names of a tenant's people in one request, and those it does not know as people of
 * another organisation. Someone who stays unknown is not asked for again for a while. Returns
 * whether Teams said anything new.
 */
export async function lookUpTeamsPeople(
  session: TeamsAuthSession,
  mris: ReadonlyArray<string>,
  deps?: TeamsApiDeps,
): Promise<boolean> {
  const isUnknown = (mri: string) => readTeamsPersonName(session.tenantId, mri) === undefined;
  const nowMs = Date.now();
  const wanted = [...new Set(mris)]
    .filter(isUnknown)
    .filter(
      (mri) => nowMs - (askedAtMs.get(personKey(session.tenantId, mri)) ?? 0) >= ASK_AGAIN_AFTER_MS,
    )
    .slice(0, MAX_PEOPLE_PER_LOOKUP);
  for (const mri of wanted) askedAtMs.set(personKey(session.tenantId, mri), nowMs);
  let hasAnswer = false;
  for (const path of [SAME_ORGANISATION_PATH, OTHER_ORGANISATIONS_PATH]) {
    const unknown = wanted.filter(isUnknown);
    if (unknown.length === 0) break;
    const problem = await lookUp(session, path, unknown, deps).then(
      () => undefined,
      classifyChatProblem,
    );
    if (problem === undefined) hasAnswer = true;
    else if (problem !== "refused") return hasAnswer;
  }
  if (!hasAnswer) return false;
  const stillUnknown = wanted.filter(isUnknown);
  for (const mri of stillUnknown) unknownPeople.add(personKey(session.tenantId, mri));
  return true;
}
