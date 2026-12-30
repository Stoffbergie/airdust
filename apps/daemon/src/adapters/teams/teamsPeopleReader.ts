import type { ChatDriver } from "../chatDriver.ts";
import type { TeamsApiDeps, TeamsAuthSession } from "./teamsApi.ts";
import { fetchTeamsBusyTimes } from "./teamsBusyTimes.ts";
import { fetchTeamsMemberIds, fetchTeamsPeople } from "./teamsPeople.ts";
import { fetchTeamsPicture } from "./teamsPicture.ts";
import { fetchTeamsPresence } from "./teamsPresence.ts";
import { fetchTeamsSeen } from "./teamsSeen.ts";

/** Reads the people of a tenant: who is where, who they are, how they look and what they are doing. */
export function createTeamsPeopleReader(
  openSession: () => Promise<TeamsAuthSession>,
  deps?: TeamsApiDeps,
): Pick<
  ChatDriver,
  | "fetchBusyTimes"
  | "fetchMemberIds"
  | "fetchPeople"
  | "fetchPicture"
  | "fetchPresence"
  | "fetchSeen"
> {
  return {
    fetchPresence: async (mris, { onSeen }) =>
      fetchTeamsPresence(await openSession(), mris, onSeen, deps),
    fetchBusyTimes: async (query) => fetchTeamsBusyTimes(await openSession(), query, deps),
    fetchMemberIds: async ({ externalId }) =>
      fetchTeamsMemberIds(await openSession(), externalId, deps),
    fetchSeen: async ({ externalId }) => fetchTeamsSeen(await openSession(), externalId, deps),
    fetchPeople: async (mris, { onFound }) =>
      fetchTeamsPeople(await openSession(), mris, onFound, deps),
    fetchPicture: async (person) => fetchTeamsPicture(await openSession(), person, deps),
  };
}
