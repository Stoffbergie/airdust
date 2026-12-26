import { Check } from "lucide-react";
import type { ReactNode } from "react";

export { DISMISS_MENUS_EVENT } from "../../lib/dismissMenus.ts";

/** One entry in a `PopMenu` or a `ContextMenu`. */
export type MenuEntry =
  | { readonly type: "separator"; readonly id: string }
  | { readonly type: "label"; readonly id: string; readonly label: string }
  | {
      readonly type: "item";
      readonly id: string;
      readonly label: string;
      readonly icon?: ReactNode | undefined;
      /** Quiet text at the right, like a number or an address. */
      readonly note?: string | undefined;
      /** Given for one of a set of choices. True for the one that holds, which has the tick. */
      readonly isChosen?: boolean | undefined;
      readonly danger?: boolean | undefined;
      readonly onSelect: () => void;
    };

export type MenuItemEntry = Extract<MenuEntry, { readonly type: "item" }>;

/** The mouse and the arrow keys move the same highlight, so only one row ever has it. */
export function menuRowClass(entry: MenuItemEntry): string {
  const tone = entry.danger
    ? "text-danger data-[highlighted]:bg-danger-soft focus:bg-danger-soft"
    : "text-ink data-[highlighted]:bg-soft focus:bg-soft";
  return `flex w-full cursor-pointer items-center text-left font-medium outline-none focus-visible:outline-none ${tone}`;
}

/** What an item shows: its icon, its name, and a quiet note or the tick of a choice at the right. */
export function MenuItemContent({ entry }: { readonly entry: MenuItemEntry }) {
  return (
    <>
      {entry.icon !== undefined && (
        <span className={`inline-flex shrink-0 ${entry.danger ? "" : "text-ink-muted"}`}>
          {entry.icon}
        </span>
      )}
      <span className="min-w-0 flex-1 truncate">{entry.label}</span>
      {entry.note !== undefined && (
        <span className="max-w-[60%] shrink-0 truncate text-[0.93em] font-normal text-ink-muted tabular-nums">
          {entry.note}
        </span>
      )}
      {entry.isChosen === true && (
        <Check size={15} strokeWidth={2.2} aria-hidden="true" className="shrink-0 text-ink" />
      )}
    </>
  );
}
