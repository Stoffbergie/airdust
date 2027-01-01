import type { MenuContentProps } from "@ui-sdk/core/menu";
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@ui-sdk/react/menu";
import { type ReactElement, useEffect, useEffectEvent, useState } from "react";

import { HoverGlide } from "../hover-glide.tsx";
import {
  DISMISS_MENUS_EVENT,
  type MenuEntry,
  MenuItemContent,
  menuRowClass,
} from "./menu-entry.tsx";

function PopMenuRow({
  entry,
  reselect,
}: {
  readonly entry: MenuEntry;
  readonly reselect: boolean;
}) {
  if (entry.type === "separator") {
    return <MenuSeparator className="mx-2.5 my-1.5 h-px bg-hairline" />;
  }
  if (entry.type === "label") {
    return (
      <MenuGroupLabel className="truncate px-2.5 pt-1.5 pb-1 text-[12.5px] text-ink-muted">
        {entry.label}
      </MenuGroupLabel>
    );
  }
  const danger = entry.danger === true ? "" : undefined;
  const className = `gap-3 rounded-[9px] px-2.5 py-2 text-[14px] leading-[19px] ${menuRowClass(entry)}`;
  if (entry.isChosen !== undefined) {
    const reselectChosen = reselect && entry.isChosen;
    return (
      <MenuRadioItem
        value={entry.id}
        label={entry.label}
        closeOnSelect
        onClick={reselectChosen ? entry.onSelect : undefined}
        onKeyDown={
          reselectChosen
            ? (event) => {
                if (event.key === "Enter" || event.key === " ") entry.onSelect();
              }
            : undefined
        }
        data-danger={danger}
        className={className}
      >
        <MenuItemContent entry={entry} />
      </MenuRadioItem>
    );
  }
  return (
    <MenuItem
      value={entry.id}
      label={entry.label}
      onSelect={entry.onSelect}
      data-danger={danger}
      className={className}
    >
      <MenuItemContent entry={entry} />
    </MenuItem>
  );
}

/** Splits the entries at each label, because a label names the group it stands in. */
function groupByLabel(items: ReadonlyArray<MenuEntry>): Array<Array<MenuEntry>> {
  const groups: Array<Array<MenuEntry>> = [];
  for (const entry of items) {
    const group = groups.at(-1);
    if (group === undefined || entry.type === "label") groups.push([entry]);
    else group.push(entry);
  }
  return groups;
}

/** A label with the entries under it. The choices among them are one set, where one holds. */
function PopMenuGroup({
  entries,
  reselect,
}: {
  readonly entries: ReadonlyArray<MenuEntry>;
  readonly reselect: boolean;
}) {
  const items = entries.filter((entry) => entry.type === "item");
  const rows = entries.map((entry) => (
    <PopMenuRow key={entry.id} entry={entry} reselect={reselect} />
  ));
  if (items.every((item) => item.isChosen === undefined)) {
    return <MenuGroup>{rows}</MenuGroup>;
  }
  return (
    <MenuRadioGroup
      value={items.find((item) => item.isChosen)?.id ?? null}
      onValueChange={(id) => items.find((item) => item.id === id)?.onSelect()}
    >
      {rows}
    </MenuRadioGroup>
  );
}

/** A menu that opens from a button. For a right click, use `ContextMenu` with the same entries. */
export function PopMenu(props: {
  readonly label: string;
  /** The button itself. It gets the click, the keys and `aria-expanded`. */
  readonly trigger: ReactElement;
  readonly items: ReadonlyArray<MenuEntry>;
  readonly side?: "top" | "bottom";
  readonly align?: "start" | "end";
  readonly widthClass?: string;
  /** When true, picking an already-chosen item still runs `onSelect`. */
  readonly reselect?: boolean;
  readonly finalFocus?: MenuContentProps["finalFocus"];
  readonly onOpenChange?: ((isOpen: boolean) => void) | undefined;
}) {
  const { onOpenChange } = props;
  const { side = "bottom", align = "end", widthClass = "w-[236px]", reselect = false } = props;
  const [open, setOpen] = useState(false);
  const changeOpen = (isOpening: boolean) => {
    setOpen(isOpening);
    onOpenChange?.(isOpening);
  };
  const onDismiss = useEffectEvent(() => changeOpen(false));
  useEffect(() => {
    if (!open) return;
    const dismiss = () => onDismiss();
    window.addEventListener(DISMISS_MENUS_EVENT, dismiss);
    return () => window.removeEventListener(DISMISS_MENUS_EVENT, dismiss);
  }, [open]);
  return (
    <Menu modal={false} open={open} onOpenChange={changeOpen}>
      <MenuTrigger render={props.trigger} />
      <MenuContent
        aria-label={props.label}
        side={side}
        align={align}
        sideOffset={8}
        collisionPadding={8}
        {...(props.finalFocus === undefined ? {} : { finalFocus: props.finalFocus })}
        className={`airdust-no-drag airdust-popover-enter airdust-pop isolate z-[70] max-h-(--available-height) overflow-y-auto p-1.5 outline-none ${widthClass}`}
      >
        <HoverGlide rows='[role^="menuitem"]' className="rounded-[9px] bg-soft" follows="focus" />
        {groupByLabel(props.items).map((group) => (
          <PopMenuGroup
            key={group[0]?.type === "label" ? group[0].id : "unlabelled"}
            entries={group}
            reselect={reselect}
          />
        ))}
      </MenuContent>
    </Menu>
  );
}
