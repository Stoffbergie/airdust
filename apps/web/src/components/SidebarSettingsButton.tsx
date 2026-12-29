import { Settings, TriangleAlert } from "lucide-react";

import type { SourceProblem } from "../lib/workspaceProblem.ts";
import { IconTooltip } from "./ui/icon-tooltip.tsx";

const BUTTON_CLASS =
  "airdust-press airdust-sidebar-item airdust-fold-in inline-flex cursor-pointer items-center justify-center rounded-[7px] text-[var(--sidebar-muted)] hover:text-[var(--sidebar-ink-active)]";

function SettingsGearButton(props: {
  readonly sizeClass: string;
  readonly tooltipSide?: "bottom" | "right" | undefined;
  readonly onOpenSettings: () => void;
}) {
  return (
    <IconTooltip label="Settings" side={props.tooltipSide}>
      <button
        type="button"
        onClick={props.onOpenSettings}
        aria-label="Settings"
        className={`${BUTTON_CLASS} ${props.sizeClass}`}
      >
        <Settings size={15} strokeWidth={1.85} aria-hidden="true" />
      </button>
    </IconTooltip>
  );
}

/** Opens Settings. While a source needs something it shows a warning that opens what puts it right. */
export function SidebarSettingsButton(props: {
  readonly problem: SourceProblem | null;
  readonly sizeClass: string;
  readonly tooltipSide?: "bottom" | "right" | undefined;
  readonly onOpenSettings: () => void;
}) {
  const { problem, sizeClass, tooltipSide, onOpenSettings } = props;
  const labelPrefix = problem?.opens === "unsent" ? "Unsent mail" : "Settings";
  return (
    <>
      <span role="status" aria-live="polite" className="sr-only">
        {problem?.message ?? ""}
      </span>
      {problem === null ? (
        <SettingsGearButton
          sizeClass={sizeClass}
          tooltipSide={tooltipSide}
          onOpenSettings={onOpenSettings}
        />
      ) : (
        <>
          <IconTooltip label={problem.message} side={tooltipSide}>
            <button
              type="button"
              onClick={problem.onResolve}
              aria-label={`${labelPrefix}, ${problem.message}`}
              className={`${BUTTON_CLASS} ${sizeClass}`}
            >
              <TriangleAlert
                size={17}
                strokeWidth={2}
                className="text-overlap"
                aria-hidden="true"
              />
            </button>
          </IconTooltip>
          {problem.opens === "unsent" && (
            <SettingsGearButton
              sizeClass={sizeClass}
              tooltipSide={tooltipSide}
              onOpenSettings={onOpenSettings}
            />
          )}
        </>
      )}
    </>
  );
}
