import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { IncomingCallView } from "@airdust/contracts";

import { openDesktopCall } from "./desktopHost.ts";
import { toastRpcError } from "./workspaceActionHelpers.ts";

/** Stops a call from ringing in Airdust, in its window and in the notification. */
export function silenceCall({ id }: IncomingCallView): void {
  void callDaemonRpc("notifications.silenceCall", { id }).catch((err: unknown) => {
    toastRpcError(err, "That call could not be silenced");
  });
}

export function answerCall(call: IncomingCallView): void {
  void openDesktopCall(call.url, call.signIn);
  silenceCall(call);
}
