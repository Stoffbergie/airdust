// @effect-diagnostics nodeBuiltinImport:off globalFetch:off
import * as NodeCrypto from "node:crypto";

import { asRecord } from "../../../formats/jsonValue.ts";
import { renewTeamsSession, type TeamsAuthSession } from "../teamsApi.ts";
import { assertTeamsResponse, isTeamsApiError, pinnedTeamsFetch } from "../teamsHttp.ts";
import { describeCodes, logCall, readCode } from "./callLog.ts";

const CALLING_CLIENT =
  "SkypeSpaces/1415/26070217343/os=mac; osVer=15; deviceType=computer; browser=chrome; browserVer=136.0.0.0/TsCallingVersion=2026.24.01.6/Ovb=0";

/** The answers that say a connection is not acceptable as offered, and not that joining is refused. */
const OFFER_REFUSED = new Set([400, 415, 422, 488]);

/** Whether Teams, in a failed request or in the end of a call, only refuses the offered connection. */
export function isOfferRefused(reason: unknown): boolean {
  const code = isTeamsApiError(reason) ? reason.status : readCode(asRecord(reason));
  return code !== undefined && OFFER_REFUSED.has(code);
}

/** One step of a call: where it goes and what it says. */
export interface CallStep {
  readonly callId: string;
  readonly url: string;
  readonly body: Record<string, unknown>;
}

/** Teams hands out addresses inside its own network, which are reached through its front door. */
function toPublicUrl(session: TeamsAuthSession, url: string): string {
  if (!new URL(url).hostname.endsWith(".skype.com")) return url;
  const { origin } = new URL(session.callService);
  return url.replace(/^https:\/\//, `${origin}/api/v2/ep/`);
}

/** Asks Teams something, and once more with a new sign-in when it refuses the one at hand. */
export async function askSignedIn<T>(
  openSession: () => Promise<TeamsAuthSession>,
  ask: (session: TeamsAuthSession) => Promise<T>,
): Promise<T> {
  const session = await openSession();
  try {
    return await ask(session);
  } catch (error) {
    if (!isTeamsApiError(error) || error.status !== 401) throw error;
    return ask(await renewTeamsSession(session));
  }
}

/** Posts one step of a call and gives back what Teams says to it. */
export async function postCallStep(
  session: TeamsAuthSession,
  { callId, url, body }: CallStep,
): Promise<Record<string, unknown>> {
  const response = await pinnedTeamsFetch(
    toPublicUrl(session, url),
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Skypetoken": session.skypeToken,
        "X-Microsoft-Skype-Client": CALLING_CLIENT,
        "X-Microsoft-Skype-Chain-Id": callId,
        "X-Microsoft-Skype-Message-Id": NodeCrypto.randomUUID(),
        "ms-teams-ring": "general",
      },
      body: JSON.stringify(body),
    },
    fetch,
  );
  const answer = asRecord(await response.json().catch(() => ({})));
  if (!response.ok) {
    logCall(`Teams refused with HTTP ${String(response.status)}, ${describeCodes(answer)}`);
  }
  assertTeamsResponse("call", response);
  return answer;
}
