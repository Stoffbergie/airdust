import type { ReactNode } from "react";

import { Icon } from "../../../ui/icons/icon.tsx";
import type { InboxItem } from "../../../workspace/workspaceTypes.ts";
import { readPlaceChange } from "../inboxItems.ts";

function RowButton(props: {
  readonly action: "settle" | "snooze" | "restore";
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      tabIndex={-1}
      data-line-action={props.action}
      aria-label={props.label}
      title={props.label}
      className="pointer-events-auto inline-flex h-[26px] w-[26px] cursor-pointer items-center justify-center rounded-[7px] text-[var(--toolbar-icon)] hover:bg-[color-mix(in_oklab,var(--ink)_8%,transparent)] hover:text-ink"
    >
      {props.children}
    </button>
  );
}

/**
 * Buttons in place of the time of a row while the pointer or the keyboard is on it. The list
 * handles their presses, and the keyboard has the shortcuts and the menu of the row for the same.
 */
export function InboxRowActions({ item }: { readonly item: InboxItem }) {
  const placeChange = readPlaceChange(item);
  return (
    <span
      data-inbox-id={item.id}
      className="airdust-line-actions pointer-events-none absolute inset-y-0 right-0.5 flex items-center pl-1.5"
    >
      {placeChange === "restore" && (
        <RowButton action="restore" label="Move to New">
          <Icon name="move-up" />
        </RowButton>
      )}
      {placeChange === "settle" && (
        <RowButton action="settle" label="Settle">
          <Icon name="check" />
        </RowButton>
      )}
      {placeChange !== "restore" && (
        <RowButton action="snooze" label="Snooze">
          <Icon name="clock" />
        </RowButton>
      )}
    </span>
  );
}
