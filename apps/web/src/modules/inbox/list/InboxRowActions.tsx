import { Icon } from "../../../ui/icons/icon.tsx";
import type { InboxItem } from "../../../workspace/workspaceTypes.ts";
import { listPlaceActions, PLACE_LOOKS, type PlaceAction } from "../placeActions.ts";

function RowButton({ action }: { readonly action: PlaceAction }) {
  const { label, shortcut, icon } = PLACE_LOOKS[action];
  return (
    <button
      type="button"
      tabIndex={-1}
      data-line-action={action}
      aria-label={label}
      title={shortcut === undefined ? label : `${label} (${shortcut})`}
      className="pointer-events-auto inline-flex h-[26px] w-[26px] cursor-pointer items-center justify-center rounded-[7px] text-[var(--toolbar-icon)] hover:bg-[color-mix(in_oklab,var(--ink)_8%,transparent)] hover:text-ink"
    >
      <Icon name={icon} />
    </button>
  );
}

/**
 * Buttons in place of the time of a row while the pointer or the keyboard is on it. The list
 * handles their presses, and the keyboard has the shortcuts and the menu of the row for the same.
 */
export function InboxRowActions({ item }: { readonly item: InboxItem }) {
  return (
    <span
      data-inbox-id={item.id}
      className="airdust-line-actions pointer-events-none absolute inset-y-0 right-0.5 flex items-center pl-1.5"
    >
      {listPlaceActions(item).map((action) => (
        <RowButton key={action} action={action} />
      ))}
    </span>
  );
}
