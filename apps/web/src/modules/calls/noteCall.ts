import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

/**
 * Has the daemon write down what only the window sees of a call. The message of an error can quote
 * what Teams sent, so only its name goes along.
 */
export function noteCall(text: string, error?: unknown): void {
  const reason = error instanceof DOMException ? error.name : "";
  void callDaemonRpc("calls.note", { note: `${text} ${reason}` }).catch(() => undefined);
}
