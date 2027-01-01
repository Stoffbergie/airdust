// @effect-diagnostics globalDate:off
import type { OutOfOffice, OwnStatus } from "@airdust/contracts";

import { asRecord, asRecords, asString } from "../../../formats/jsonValue.ts";
import type { OwnPresenceApp } from "../../appModule.ts";
import type { OwnIdentity } from "../../presence/store/ownPresenceState.ts";
import type { PersonPresence } from "../../presence/store/peoplePresence.ts";
import { parseTeamsAccountId } from "../signIn/tokenCrypto.ts";
import { isTeamsSessionUnlocked } from "../signIn/tokenStore.ts";
import { ensureTeamsSession, requestTeams, type TeamsAuthSession } from "../teamsApi.ts";
import { isTeamsApiError } from "../teamsHttp.ts";
import { fetchTeamsPresence } from "./teamsPresence.ts";

/** Teams ends a status without an end after a day, so one that stays gets an end far away. */
const NEVER = "2099-12-31T00:00:00.000Z";

async function openSession(accountId: string): Promise<TeamsAuthSession> {
  const { tenantId = "", oid = "" } = parseTeamsAccountId(accountId) ?? {};
  return ensureTeamsSession(tenantId, oid);
}

async function changeOwnPresence(
  accountId: string,
  change: {
    readonly path: string;
    readonly method: "PUT" | "POST" | "DELETE";
    readonly body?: Record<string, unknown>;
  },
): Promise<void> {
  const session = await openSession(accountId);
  await requestTeams(session, {
    operation: "own presence",
    url: `${session.presenceService}/v1/me/${change.path}`,
    method: change.method,
    body: change.body,
    signIn: "people",
  });
}

/** Tells Teams that this computer is there, which Teams forgets when it is not told again. */
async function tellTeamsOnline(accountId: string, endpointId: string): Promise<void> {
  const stayActive = { path: "reportmyactivity/", method: "POST" } as const;
  const body = { endpointId, isActive: true };
  try {
    await changeOwnPresence(accountId, { ...stayActive, body });
  } catch (error) {
    if (!isTeamsApiError(error) || error.status !== 404) throw error;
    await changeOwnPresence(accountId, {
      path: "endpoints/",
      method: "PUT",
      body: {
        id: endpointId,
        availability: "Available",
        activity: "Available",
        deviceType: "Desktop",
      },
    });
    await changeOwnPresence(accountId, { ...stayActive, body });
  }
}

/** Tells Teams that this computer is gone, which Teams may have found out by itself. */
async function tellTeamsGone(accountId: string, endpointId: string): Promise<void> {
  try {
    await changeOwnPresence(accountId, { path: `endpoints/${endpointId}`, method: "DELETE" });
  } catch (error) {
    if (!isTeamsApiError(error) || error.status !== 404) throw error;
  }
}

/** Shows the owner as busy with their status, or takes that away. */
async function setTeamsStatus(accountId: string, status: OwnStatus | undefined): Promise<boolean> {
  if (status === undefined) {
    await changeOwnPresence(accountId, {
      path: "publishnote",
      method: "PUT",
      body: { message: "" },
    });
    await changeOwnPresence(accountId, { path: "forceavailability/", method: "PUT" });
    return true;
  }
  const { emoji, text, untilMs } = status;
  const end = untilMs === undefined ? NEVER : new Date(untilMs).toISOString();
  await changeOwnPresence(accountId, {
    path: "forceavailability/",
    method: "PUT",
    body: { availability: "Busy", desiredExpirationTime: end },
  });
  await changeOwnPresence(accountId, {
    path: "publishnote",
    method: "PUT",
    body: { message: `${emoji} ${text}`.trim(), expiry: end },
  });
  return true;
}

async function readReplies(session: TeamsAuthSession): Promise<Record<string, unknown>> {
  const response = await requestTeams(session, {
    operation: "out of office",
    url: `${session.middleTier}/beta/users/automaticRepliesSetting`,
    signIn: "people",
  });
  return asRecord(await response.json());
}

/** Whether these replies are for that time away, and not what the owner made of them in Outlook. */
function isForTimeAway(replies: Record<string, unknown>, { fromMs, backMs }: OutOfOffice): boolean {
  return (
    replies["status"] === "scheduled" &&
    Date.parse(asString(replies["scheduledStartDateTime"])) === fromMs &&
    Date.parse(asString(replies["scheduledEndDateTime"])) === backMs
  );
}

/** The replies for a time away. Who outside the company gets one stays as it was. */
function writeReplies(replies: Record<string, unknown>, away: OutOfOffice) {
  return {
    ...replies,
    status: "scheduled",
    internalReplyMessage: away.message,
    externalReplyMessage: away.message,
    scheduledStartDateTime: new Date(away.fromMs).toISOString(),
    scheduledEndDateTime: new Date(away.backMs).toISOString(),
  };
}

/**
 * Turns on the replies of Teams and Outlook for a time away, or turns them off. Replies that no
 * longer are for a time away in `before` were changed in Outlook, and are not turned off.
 */
async function setTeamsOutOfOffice(
  accountId: string,
  away: OutOfOffice | undefined,
  before: ReadonlyArray<OutOfOffice>,
): Promise<void> {
  const session = await openSession(accountId);
  const replies = await readReplies(session);
  if (away === undefined && !before.some((told) => isForTimeAway(replies, told))) return;
  await requestTeams(session, {
    operation: "out of office",
    url: `${session.middleTier}/beta/users/updateAutomaticRepliesSetting`,
    method: "POST",
    body: away === undefined ? { ...replies, status: "disabled" } : writeReplies(replies, away),
    signIn: "people",
  });
}

/** Asks Teams how the owner looks to others right now. */
async function readTeamsOwnPresence(accountId: string): Promise<PersonPresence | undefined> {
  const session = await openSession(accountId);
  let seen: PersonPresence | undefined;
  await fetchTeamsPresence(session, [session.selfMri], (_person, { presence, outOfOffice }) => {
    seen = outOfOffice === undefined ? presence : "outOfOffice";
  });
  return seen;
}

async function readTeamsIdentity(accountId: string): Promise<OwnIdentity> {
  const { tenantId } = parseTeamsAccountId(accountId) ?? {};
  const session = await openSession(accountId);
  const response = await requestTeams(session, {
    operation: "company name",
    url: `${session.middleTier}/beta/users/tenants`,
    signIn: "people",
  });
  const tenants = asRecords(await response.json());
  const own = tenants.find((tenant) => asString(tenant["tenantId"]) === tenantId);
  return { name: asString(own?.["tenantName"]) };
}

/** The owner in Teams, which adds the meetings of its own calendar itself. */
export const TEAMS_OWN_PRESENCE: OwnPresenceApp = {
  isSignedIn: () => isTeamsSessionUnlocked(),
  tellOnline: tellTeamsOnline,
  tellGone: tellTeamsGone,
  setStatus: setTeamsStatus,
  setOutOfOffice: setTeamsOutOfOffice,
  readShown: readTeamsOwnPresence,
  readIdentity: readTeamsIdentity,
};
