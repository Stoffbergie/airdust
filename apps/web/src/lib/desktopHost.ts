/** Returns true when the web UI is hosted inside the Electron `Airdust.app` shell. */
export function isDesktopHost(): boolean {
  return (
    typeof window !== "undefined" &&
    (window as { readonly __AIRDUST_DESKTOP__?: unknown }).__AIRDUST_DESKTOP__ === true
  );
}
