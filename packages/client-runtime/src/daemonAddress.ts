/**
 * Default short path segment for the owner-only local daemon Unix domain socket (`sun_path <= 104
 * B`).
 */
export const DEFAULT_SOCKET_NAME = "d.sock";

/** Transport address descriptor used by UI shells connecting to `airdustd`. */
export interface DaemonAddress {
  readonly transport: "unix" | "loopback";
  readonly target: string;
}

/** Builds a loopback HTTP RPC/SSE endpoint descriptor for browser development mode. */
export function loopbackDaemonAddress(port: number): DaemonAddress {
  return {
    transport: "loopback",
    target: `http://127.0.0.1:${String(port)}/api`,
  };
}
