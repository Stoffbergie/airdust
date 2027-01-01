import { asRecord, asRecords, asString } from "../../../formats/jsonValue.ts";
import type { SeenUpTo } from "../../chat/store/messages/seenUpTo.ts";
import { requestTeams, type TeamsApiDeps, type TeamsAuthSession } from "../teamsApi.ts";

/** Reads how far each person in a chat has read. Teams refuses that for a channel. */
export async function fetchTeamsSeen(
  session: TeamsAuthSession,
  conversationId: string,
  deps?: TeamsApiDeps,
): Promise<ReadonlyArray<SeenUpTo>> {
  const url = `${session.chatService}/v1/threads/${encodeURIComponent(conversationId)}/consumptionhorizons`;
  const response = await requestTeams(session, { operation: "read positions", url }, deps);
  const { consumptionhorizons } = asRecord(await response.json());
  return asRecords(consumptionhorizons).flatMap((entry) => {
    const horizon = asString(entry["consumptionhorizon"]).split(";");
    const [upToMs = 0, atMs = 0] = horizon.map((ms) => Number(ms) || 0);
    if (upToMs === 0) return [];
    return [{ personId: asString(entry["id"]), upToMs, atMs: atMs || undefined }];
  });
}
