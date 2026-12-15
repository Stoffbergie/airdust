/// <reference types="vite/client" />
import type { DesktopBridge } from "@teamdust/contracts";

declare global {
  interface Window {
    readonly teamdustDesktop?: DesktopBridge;
  }
}
