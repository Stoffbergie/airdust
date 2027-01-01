import { restartToUpdate, useAppUpdate } from "../lib/appUpdate.ts";
import { type DesktopUpdateCheckResult, openExternalLink } from "../lib/desktopHost.ts";
import { nameVersion } from "../lib/nameVersion.ts";
import { runUpdateCheck, useUpdateCheck } from "../lib/updateCheck.ts";
import { useRestoreButtonFocus } from "../lib/useRestoreButtonFocus.ts";
import { ActionButton } from "./ui/action-button.tsx";
import { SettingRow } from "./ui/setting-row.tsx";

function describeUpdate({ update, answer }: ReturnType<typeof useAppUpdate>): string | undefined {
  if (update === undefined) return undefined;
  if (!update.isReady) return `Downloading ${update.version}`;
  if (answer === "unsent") return "Something is still being sent. Try again when it is out";
  if (answer === "failed") return `${update.version} could not be put in place`;
  return `${update.version} is ready`;
}

function describeCheck(result: DesktopUpdateCheckResult | undefined): string | undefined {
  if (result?.status === "error") return "Could not check right now";
  if (result?.status !== "update_available" || result.isByHand !== true) return undefined;
  return `${result.latestVersion ?? "A new version"} is out. Run brew upgrade --cask airdust`;
}

function UpdateButton({ version }: { readonly version: string | undefined }) {
  const { update } = useAppUpdate();
  const { isChecking, result } = useUpdateCheck();
  const { buttonRef, rememberFocus } = useRestoreButtonFocus(isChecking);
  if (update?.isReady === true) {
    return (
      <ActionButton tone="soft" onClick={() => void restartToUpdate()}>
        Restart to update
      </ActionButton>
    );
  }
  if (update !== undefined) return null;
  if (isChecking) {
    return <span className="px-2 text-[13.5px] font-medium text-ink-muted">Checking</span>;
  }
  return (
    <ActionButton
      ref={buttonRef}
      tone="soft"
      onClick={() => {
        rememberFocus();
        runUpdateCheck(version ?? "");
      }}
    >
      {result?.status === "up_to_date" ? "Up to date" : "Check now"}
    </ActionButton>
  );
}

/** Which Airdust this is, and the way to a newer one. */
export function UpdatesRow({
  version,
  build,
}: {
  readonly version: string | undefined;
  readonly build: string | undefined;
}) {
  const appUpdate = useAppUpdate();
  const { isChecking, result } = useUpdateCheck();
  const detail = describeUpdate(appUpdate) ?? (isChecking ? undefined : describeCheck(result));
  const settled = result?.status === "up_to_date" ? "Up to date" : "";
  const releaseUrl = result?.status === "update_available" ? result.releaseUrl : undefined;
  return (
    <SettingRow
      name={version === undefined ? "Airdust" : nameVersion(version, build)}
      detail={detail}
    >
      <span role="status" aria-live="polite" className="sr-only">
        {isChecking ? "Checking for updates" : (detail ?? settled)}
      </span>
      {releaseUrl !== undefined && (
        <ActionButton tone="ghost" onClick={() => openExternalLink(releaseUrl)}>
          What’s new
        </ActionButton>
      )}
      <UpdateButton version={version} />
    </SettingRow>
  );
}
