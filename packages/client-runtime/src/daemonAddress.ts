/** Default path segment for the owner-only local daemon Unix domain socket. */
export const DEFAULT_SOCKET_NAME = "airdust.sock";

/** Transport address descriptor used by UI shells connecting to `airdustd`. */
export interface DaemonAddress {
  readonly transport: "unix" | "loopback";
  readonly target: string;
}

/** Builds a loopback WebSocket endpoint descriptor for browser development mode. */
export function loopbackDaemonAddress(port: number): DaemonAddress {
  return {
    transport: "loopback",
    target: `ws://127.0.0.1:${String(port)}/ws`,
  };
}
