import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { IncomingCallView } from "@airdust/contracts";

import { openDesktopCall } from "../../window/desktopHost.ts";
import { showFailure } from "../../window/notices.ts";

/** Stops a call from ringing in Airdust, in its window and in the notification. */
export function silenceCall({ id }: IncomingCallView): void {
  void callDaemonRpc("notifications.silenceCall", { id }).catch((err: unknown) => {
    showFailure(err, "That call could not be silenced");
  });
}

/** Asks which call a notification was about, which is known before any chat is read. */
export function findToldCall(id: string): Promise<IncomingCallView | null> {
  return callDaemonRpc<IncomingCallView | null>("notifications.findCall", { id }).catch(() => null);
}

export function answerCall(call: IncomingCallView): void {
  void openDesktopCall(call.url, call.signIn);
  silenceCall(call);
}
