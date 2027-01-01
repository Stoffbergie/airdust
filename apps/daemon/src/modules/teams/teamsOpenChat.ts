// @effect-diagnostics globalDate:off
import { KnownFailure } from "@airdust/shared/app/knownFailure";

import { asRecord, asString } from "../../formats/jsonValue.ts";
import { requestTeams, type TeamsApiDeps, type TeamsAuthSession } from "./teamsApi.ts";

const RECENTLY_OPENED_TTL_MS = 10 * 60_000;
const recentlyOpened = new Map<string, Map<string, number>>();

/** Records a newly opened Teams chat so an older in-flight listing cannot hide it. */
function noteOpenedTeamsConversation(accountId: string, externalId: string): void {
  const map = recentlyOpened.get(accountId) ?? new Map<string, number>();
  map.set(externalId, Date.now());
  recentlyOpened.set(accountId, map);
}

/** Returns recently opened Teams chat IDs that are not yet reflected in this listing. */
export function readProtectedTeamsExternalIds(
  accountId: string,
  conversations: ReadonlyArray<{ readonly externalId: string }>,
  fetchedAtMs: number,
): ReadonlyArray<string> {
  const map = recentlyOpened.get(accountId);
  if (map === undefined || map.size === 0) return [];
  const listedIds = new Set(conversations.map((conv) => conv.externalId));
  const protectedIds: Array<string> = [];
  for (const [id, openedAtMs] of map) {
    if (
      fetchedAtMs - openedAtMs >= RECENTLY_OPENED_TTL_MS ||
      (listedIds.has(id) && fetchedAtMs >= openedAtMs)
    ) {
      map.delete(id);
    } else {
      protectedIds.push(id);
    }
  }
  if (map.size === 0) recentlyOpened.delete(accountId);
  return protectedIds;
}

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
  options?: {
    readonly accountId?: string | undefined;
    readonly deps?: TeamsApiDeps | undefined;
    readonly beforeAttempt?: (() => void) | undefined;
  },
): Promise<{ readonly externalId: string }> {
  const selfLower = session.selfMri.toLowerCase();
  const peerMris = [
    ...new Set(
      personIds.map(toTeamsMri).filter((id) => id.length > 0 && id.toLowerCase() !== selfLower),
    ),
  ];
  if (peerMris.length === 0) throw new KnownFailure("Choose at least one person.");
  const members = [
    { id: session.selfMri, role: "Admin" },
    ...peerMris.map((id) => ({ id, role: "Admin" })),
  ];
  const properties =
    peerMris.length === 1
      ? { threadType: "chat", fixedRoster: "true", isOneOnOne: "true" }
      : { threadType: "chat" };
  const response = await requestTeams(
    session,
    {
      operation: "openConversation",
      url: `${session.chatService}/v1/threads`,
      method: "POST",
      body: { members, properties },
      beforeAttempt: options?.beforeAttempt,
    },
    options?.deps,
  );
  const fromHeader = readThreadIdFromLocation(response.headers.get("location"));
  const externalId =
    fromHeader.length > 0
      ? fromHeader
      : asString(asRecord(await response.json().catch(() => null))["id"]);
  if (externalId.length === 0) throw new Error("Teams did not return a conversation.");
  if (options?.accountId !== undefined) noteOpenedTeamsConversation(options.accountId, externalId);
  return { externalId };
}
