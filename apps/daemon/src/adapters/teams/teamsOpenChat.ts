// @effect-diagnostics globalFetch:off
import { asRecord, asString } from "../jsonValue.ts";
import { TEAMS_USER_AGENT, type TeamsApiDeps, type TeamsAuthSession } from "./teamsApi.ts";
import { assertTeamsResponse, pinnedTeamsFetch } from "./teamsHttp.ts";

function toTeamsMri(personId: string): string {
  const trimmed = personId.trim();
  return trimmed.startsWith("8:") ? trimmed : `8:orgid:${trimmed}`;
}

function readThreadIdFromLocation(location: string | null): string {
  if (location === null) return "";
  const segment = location.split("/threads/")[1]?.split(/[/?#]/)[0] ?? "";
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** Opens an existing 1:1 chat or creates a group chat in Microsoft Teams. */
export async function openTeamsConversation(
  session: TeamsAuthSession,
  personIds: ReadonlyArray<string>,
  deps?: TeamsApiDeps,
): Promise<{ readonly externalId: string }> {
  const selfLower = session.selfMri.toLowerCase();
  const peerMris = [
    ...new Set(
      personIds.map(toTeamsMri).filter((id) => id.length > 0 && id.toLowerCase() !== selfLower),
    ),
  ];
  if (peerMris.length === 0) throw new Error("Choose at least one person.");
  const members = [
    { id: session.selfMri, role: "Admin" },
    ...peerMris.map((id) => ({ id, role: "Admin" })),
  ];
  const properties =
    peerMris.length === 1
      ? { threadType: "chat", fixedRoster: "true", isOneOnOne: "true" }
      : { threadType: "chat" };
  const response = await pinnedTeamsFetch(
    `${session.chatService}/v1/threads`,
    {
      method: "POST",
      headers: {
        Authentication: `skypetoken=${session.skypeToken}`,
        "Content-Type": "application/json",
        "User-Agent": TEAMS_USER_AGENT,
      },
      body: JSON.stringify({ members, properties }),
    },
    deps?.fetchImpl ?? fetch,
  );
  assertTeamsResponse("openConversation", response);
  const fromHeader = readThreadIdFromLocation(response.headers.get("location"));
  if (fromHeader.length > 0) return { externalId: fromHeader };
  const json = await response.json().catch(() => null);
  const fromBody = asString(asRecord(json)["id"]);
  if (fromBody.length === 0) throw new Error("Teams did not return a conversation.");
  return { externalId: fromBody };
}
