import { ensureTeamsSession } from "../adapters/teams/teamsApi.ts";
import { fetchTeamsBusyTimes } from "../adapters/teams/teamsBusyTimes.ts";
import { parseTeamsAccountId } from "../adapters/teams/tokenCrypto.ts";
import { sqlGet } from "../store/queryRows.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { str } from "./rpcHelpers.ts";

const MAX_PEOPLE_ASKED = 20;

/** Asks Teams when people are busy. Nobody is known when it cannot be asked. */
export async function askBusyTimes(ctx: DaemonRpcContext, p: Record<string, unknown>) {
  const emails = (Array.isArray(p["emails"]) ? p["emails"] : [])
    .filter((email): email is string => typeof email === "string" && email.includes("@"))
    .slice(0, MAX_PEOPLE_ASKED);
  const nobodyKnown = emails.map((email) => ({ email, isKnown: false, busy: [] }));
  const account = sqlGet<{ readonly id: string }>(
    ctx.store.db,
    `SELECT id FROM accounts WHERE id = ? AND source = 'teams' AND enabled = 1`,
    str(p, "teamsAccountId"),
  );
  const identity = parseTeamsAccountId(account?.id ?? "");
  const { fromMs, toMs } = p;
  const canAsk = ctx.mode === "live" && identity !== undefined && emails.length > 0;
  if (!canAsk || typeof fromMs !== "number" || typeof toMs !== "number") return nobodyKnown;
  try {
    const session = await ensureTeamsSession(identity.tenantId, identity.oid);
    return await fetchTeamsBusyTimes(session, { emails, fromMs, toMs });
  } catch {
    return nobodyKnown;
  }
}
