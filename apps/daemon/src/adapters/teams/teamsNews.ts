// @effect-diagnostics nodeBuiltinImport:off globalTimers:off
import * as NodeCrypto from "node:crypto";

import { asRecord, asRecords, asString } from "../jsonValue.ts";
import { askSignedIn } from "./calls/callService.ts";
import type { TrouterRequest } from "./calls/trouterFrames.ts";
import { TrouterSocket } from "./calls/TrouterSocket.ts";
import { ensureTeamsSession, requestTeams, type TeamsAuthSession } from "./teamsApi.ts";
import { isIgnoredTeamsId } from "./teamsConversations.ts";
import { parseTeamsAccountId } from "./tokenCrypto.ts";
import { getUnlockedTeamsAuthToken } from "./tokenStore.ts";

const REGISTRAR_URL = "https://teams.microsoft.com/registrar/prod/V2/registrations";
/** Short, so that Teams soon forgets what a crash or quit leaves behind. */
const REGISTERED_FOR_S = 20 * 60;
const REGISTER_AGAIN_MS = 16 * 60_000;
const NEWS_KINDS = new Set(["NewMessage", "MessageUpdate"]);
const QUIET_MESSAGES = new Set(["Control/Typing", "Control/ClearTyping", "Control/LiveState"]);

interface TeamsNewsListener {
  /** Something was written or changed in this conversation. */
  readonly onNews: (conversationId: string) => void;
  /** The connection ended without being asked to. */
  readonly onLost: () => void;
}

function readConversationId(event: Record<string, unknown>): string {
  const resource = asRecord(event["resource"]);
  const link = asString(resource["conversationLink"]) || asString(event["resourceLink"]);
  const [, id = ""] = /\/(?:conversations|threads)\/([^/?;]+)/i.exec(link) ?? [];
  return id.replaceAll(/%3A/gi, ":").replaceAll("%40", "@");
}

/** Lists the conversations with news, of those that Airdust shows. */
function listConversationsWithNews({ url, body }: TrouterRequest): ReadonlyArray<string> {
  if (!url.endsWith("/messaging")) return [];
  const several = asRecords(body["eventMessages"]);
  const events = several.length > 0 ? several : [body];
  const news = events.filter(
    (event) =>
      NEWS_KINDS.has(asString(event["resourceType"])) &&
      !QUIET_MESSAGES.has(asString(asRecord(event["resource"])["messagetype"])),
  );
  return news.map(readConversationId).filter((id) => id !== "" && !isIgnoredTeamsId(id));
}

/** Asks Teams to send the news of this account to an open connection. */
async function register(
  session: TeamsAuthSession,
  { inbox, endpointId }: TrouterSocket["address"],
): Promise<void> {
  await requestTeams(session, {
    operation: "news registration",
    url: REGISTRAR_URL,
    method: "POST",
    signIn: "people",
    body: {
      clientDescription: {
        appId: "TeamsCDLWebWorker",
        aesKey: "",
        languageId: "en-US",
        platform: "edge",
        templateKey: "TeamsCDLWebWorker_2.1",
        platformUIVersion: "1.0.0",
      },
      registrationId: endpointId,
      nodeId: "",
      transports: { TROUTER: [{ context: "", path: inbox, ttl: REGISTERED_FOR_S }] },
    },
  });
}

async function unregister(session: TeamsAuthSession, endpointId: string): Promise<void> {
  await requestTeams(session, {
    operation: "news registration",
    url: `${REGISTRAR_URL}/${endpointId}`,
    method: "DELETE",
    signIn: "people",
  });
}

/**
 * Hears from Teams which conversations of an account have news, for as long as it is not closed.
 * Teams is not told that anybody is there, so the owner does not show as online because of it.
 */
export async function listenToTeams(
  accountId: string,
  { onNews, onLost }: TeamsNewsListener,
): Promise<{ readonly close: () => void }> {
  const { tenantId = "", oid = "" } = parseTeamsAccountId(accountId) ?? {};
  const openSession = async () => ensureTeamsSession(tenantId, oid);
  const socket = await askSignedIn(openSession, async (session) =>
    TrouterSocket.open(session, getUnlockedTeamsAuthToken(tenantId, oid)?.token ?? "", {
      endpointId: NodeCrypto.randomUUID(),
      isSomeoneThere: false,
      onRequest: (request) => listConversationsWithNews(request).forEach(onNews),
      onLost: () => {
        clearInterval(renewal);
        onLost();
      },
    }),
  );
  const registerNow = async () => register(await openSession(), socket.address);
  const close = () => {
    clearInterval(renewal);
    socket.close();
    openSession()
      .then(async (session) => unregister(session, socket.address.endpointId))
      .catch(() => undefined);
  };
  const renewal = setInterval(() => {
    registerNow().catch(() => {
      close();
      onLost();
    });
  }, REGISTER_AGAIN_MS).unref();
  try {
    await registerNow();
  } catch (error) {
    close();
    throw error;
  }
  return { close };
}
