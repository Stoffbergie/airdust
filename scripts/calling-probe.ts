// @effect-diagnostics nodeBuiltinImport:off globalFetch:off globalConsole:off -- Read-only macOS diagnostic probe for Teams WebRTC calling prerequisites.
import { parseTeamsMeetingLink } from "../apps/server/src/teams/calling/meetingLink.ts";
import { fetchTrapIceServers } from "../apps/server/src/teams/calling/trapRelay.ts";
import { TrouterClient } from "../apps/server/src/teams/calling/trouterClient.ts";
import { TeamsApiClient } from "../apps/server/src/teams/TeamsApi.ts";

function parseArgs(argv: ReadonlyArray<string>): {
  readonly region: "global" | "eu";
  readonly joinUrl: string | null;
  readonly probeRegistrar: boolean;
} {
  let region: "global" | "eu" = "global";
  let joinUrl: string | null = null;
  let probeRegistrar = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--eu") region = "eu";
    if (arg === "--register") probeRegistrar = true;
    if (arg === "--join-url" && argv[i + 1]) {
      joinUrl = argv[i + 1] ?? null;
      i += 1;
    }
  }
  return { region, joinUrl, probeRegistrar };
}

async function main(): Promise<void> {
  const { region, joinUrl, probeRegistrar } = parseArgs(process.argv.slice(2));
  const api = new TeamsApiClient();
  const session = await api.ensureSession();
  console.log("[1/3] authz OK", {
    tenantId: session.tenantId,
    selfMri: session.selfMri,
    skypeTokenLen: session.skypeToken.length,
    regionGtms: session.regionGtms,
  });

  const trap = await fetchTrapIceServers({
    skypeToken: session.skypeToken,
    region,
  });
  console.log("[2/3] TRAP /trap/tokens OK", {
    rawRelayCount: trap.rawRelayCount,
    expiresInSeconds: trap.expiresInSeconds,
    iceServerCount: trap.iceServers.length,
    urls: trap.iceServers.flatMap((server) => server.urls),
  });

  const trouter = new TrouterClient({
    skypeToken: session.skypeToken,
    authToken: session.authToken.token,
    region,
    register: false,
    onEvent: (event) => {
      console.log("[trouter event]", event.kind, event.requestUrl);
    },
  });

  try {
    const allocation = await trouter.connect();
    console.log("[3/3] Trouter v4 connected (read-only, not registered)", {
      socketio: allocation.socketio,
      surl: allocation.surl,
      ccid: allocation.ccid,
    });

    if (probeRegistrar) {
      try {
        const regResults = await trouter.registerEndpoints();
        console.log("[--register] Registrar POST results", regResults);
      } finally {
        const cleanup = await trouter.unregisterEndpoints();
        console.log("[--register] Registrar DELETE cleanup", cleanup);
      }
    }

    if (joinUrl !== null) {
      const locator = parseTeamsMeetingLink(joinUrl);
      console.log("[optional] Parsed meetup-join locator", locator);
    }
  } finally {
    trouter.stop();
  }
}

void main().catch((error: unknown) => {
  console.error("calling-probe failed:", error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
