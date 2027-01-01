import { CircleArrowUp } from "lucide-react";

import { restartToUpdate, useAppUpdate } from "../lib/appUpdate.ts";
import { IconTooltip } from "./ui/icon-tooltip.tsx";

const FILL_CLASS =
  "airdust-sidebar-item airdust-sidebar-active cursor-pointer rounded-[7px] text-[var(--sidebar-ink-active)] disabled:cursor-default";

function nameButton({ update, answer, isRestarting }: ReturnType<typeof useAppUpdate>): string {
  if (isRestarting) return "Restarting";
  if (answer === "unsent") return "Something is not sent yet";
  if (answer === "unsaved") return "A draft is not saved yet";
  return `Update to ${update?.version ?? "the new version"}`;
}

/** Restarts into the newer version. It is only there once that is all it takes. */
export function SidebarUpdateButton({ isWide = false }: { readonly isWide?: boolean }) {
  const appUpdate = useAppUpdate();
  if (appUpdate.update?.isReady !== true) return null;
  const label = nameButton(appUpdate);
  const button = (
    <button
      type="button"
      data-fold="update"
      aria-label={label}
      disabled={appUpdate.isRestarting}
      onClick={() => void restartToUpdate()}
      className={`${FILL_CLASS} ${
        isWide
          ? "mb-1 flex h-[31px] w-full items-center gap-2.5 px-2.5 text-[13.5px] font-medium tracking-[-0.01em]"
          : "inline-flex h-8 w-8 items-center justify-center"
      }`}
    >
      <CircleArrowUp size={15.5} strokeWidth={1.85} className="shrink-0" aria-hidden="true" />
      {isWide && <span className="airdust-fold-in truncate">{label}</span>}
    </button>
  );
  return isWide ? (
    button
  ) : (
    <IconTooltip label={label} side="right">
      {button}
    </IconTooltip>
  );
}
