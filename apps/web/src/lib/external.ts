/** Opens an external URL through Electron's shell when available, else a safe new browser tab. */
export async function openExternalLink(url: string): Promise<void> {
  if (window.teamdustDesktop !== undefined) {
    await window.teamdustDesktop.openExternal(url);
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}
