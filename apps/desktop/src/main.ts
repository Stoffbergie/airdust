import { DEFAULT_SOCKET_NAME } from "@airdust/client-runtime/daemonAddress";

/** Desktop shell bootstrap placeholder; Electron window host with RunAsNode disabled lands in Phase 4. */
export function resolveDesktopSocketName(): string {
  return DEFAULT_SOCKET_NAME;
}
