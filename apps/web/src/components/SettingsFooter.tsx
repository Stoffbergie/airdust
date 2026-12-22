import { toast } from "@ui-sdk/react/toast";
import { useState } from "react";

import { checkDesktopForUpdates, openExternalLink } from "../lib/desktopHost.ts";
import type { SourceSetupId } from "../lib/workspaceTypes.ts";

async function runUpdateCheckToast(daemonVersion: string): Promise<void> {
  const result = await checkDesktopForUpdates(daemonVersion);
  if (result.status === "update_available" && result.latestVersion !== undefined) {
    const url = result.releaseUrl;
    toast(`Airdust ${result.latestVersion} is available`, {
      description: "Run brew upgrade --cask airdust",
      ...(url !== undefined
        ? { action: { label: "Release", onAction: () => openExternalLink(url) } }
        : {}),
    });
    return;
  }
  if (result.status === "up_to_date") {
    toast(`Airdust ${result.currentVersion} is up to date`);
    return;
  }
  toast("Could not check for updates right now");
}

/** Settings footer with the version, the update check and, once loaded, the setup steps. */
export function SettingsFooter(props: {
  readonly workspaceLoaded: boolean;
  readonly daemonVersion: string;
  readonly onOpenSourceSetup: (src: SourceSetupId) => void;
}) {
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const handleCheckUpdates = () => {
    if (checkingUpdates) return;
    setCheckingUpdates(true);
    void runUpdateCheckToast(props.daemonVersion).finally(() => setCheckingUpdates(false));
  };
  return (
    <footer className="flex h-11 shrink-0 items-center justify-between border-t border-hairline bg-surface-subtle px-5 text-[12px] text-ink-muted">
      <span>{props.workspaceLoaded ? `Airdust ${props.daemonVersion}` : "Airdust"}</span>
      <div className="inline-flex items-center gap-4">
        {props.workspaceLoaded && (
          <>
            <button
              type="button"
              onClick={() => props.onOpenSourceSetup("permissions")}
              className="cursor-pointer font-medium text-ink-secondary hover:text-ink"
            >
              Permissions…
            </button>
            <button
              type="button"
              onClick={() => props.onOpenSourceSetup("choose")}
              className="cursor-pointer font-medium text-ink-secondary hover:text-ink"
            >
              Set up sources…
            </button>
          </>
        )}
        <button
          type="button"
          disabled={checkingUpdates}
          onClick={handleCheckUpdates}
          className="cursor-pointer font-medium text-ink-secondary hover:text-ink disabled:opacity-50"
        >
          {checkingUpdates ? "Checking…" : "Check for updates"}
        </button>
      </div>
    </footer>
  );
}
