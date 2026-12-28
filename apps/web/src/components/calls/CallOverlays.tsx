import { isSameCall } from "../../lib/callLobby.ts";
import { useLiveCall } from "../../lib/calls/liveCall.ts";
import type { useAirdustWorkspace } from "../../lib/useAirdustWorkspace.ts";
import { CallLobby } from "../CallLobby.tsx";
import { IncomingCall } from "../IncomingCall.tsx";
import { CallBar } from "./CallBar.tsx";
import { CallScreen } from "./CallScreen.tsx";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

/** The screen before a call, which is also where the call itself is once Airdust joined it. */
function OpenCall({ ws }: { readonly ws: Workspace }) {
  const { lobbyCall, snapshot, nowMs, revision } = ws;
  const liveCall = useLiveCall();
  if (liveCall !== null && lobbyCall !== null && isSameCall(lobbyCall, liveCall.lobby)) {
    return <CallScreen call={liveCall} />;
  }
  const fixedNowMs = snapshot?.mode === "local-fixtures" ? nowMs : undefined;
  return (
    <>
      {liveCall !== null && <CallBar call={liveCall} />}
      {lobbyCall !== null && (
        <CallLobby
          key={`${lobbyCall.eventId ?? ""} ${lobbyCall.joinUrl}`}
          call={lobbyCall}
          accounts={ws.accounts}
          fixedNowMs={fixedNowMs}
          revision={revision}
        />
      )}
    </>
  );
}

/** Everything about calls that lies over the rest of the window. */
export function CallOverlays({ ws }: { readonly ws: Workspace }) {
  return (
    <>
      <OpenCall ws={ws} />
      <IncomingCall calls={ws.snapshot?.incomingCalls ?? []} />
    </>
  );
}
