import type { ReactNode } from "react";

import { ActionButton } from "../../../ui/controls/action-button.tsx";

/** What a button at the bottom of the panel does. */
export interface PanelAction {
  readonly label: string;
  readonly tone?: "primary" | "danger" | undefined;
  readonly onClick: () => void;
  /** Whether one click does it, also while a menu is open. */
  readonly isNotice?: boolean | undefined;
}

/** The bar at the bottom of the panel: one line, a quiet way back and one button. */
export function EventPanelFooter(props: {
  readonly line: ReactNode;
  readonly back?: PanelAction | undefined;
  readonly action?: PanelAction | undefined;
  readonly isBusy: boolean;
}) {
  const { back, action, isBusy } = props;
  return (
    <footer className="flex min-h-[68px] shrink-0 flex-wrap items-center justify-end gap-1.5 border-t border-hairline bg-[color-mix(in_oklab,var(--ink)_3%,var(--sheet-canvas))] py-3 pr-3.5 pl-[22px]">
      <div className="min-w-0 flex-1 text-[14px] leading-[18px] font-medium text-ink">
        {props.line}
      </div>
      {back !== undefined && (
        <ActionButton
          tone="ghost"
          size="lg"
          data-notice-action={back.isNotice}
          disabled={isBusy}
          onClick={back.onClick}
        >
          {back.label}
        </ActionButton>
      )}
      {action !== undefined && (
        <ActionButton
          tone={action.tone ?? "primary"}
          size="lg"
          disabled={isBusy}
          onClick={action.onClick}
          className="max-w-full text-left whitespace-normal"
        >
          {action.label}
        </ActionButton>
      )}
    </footer>
  );
}
