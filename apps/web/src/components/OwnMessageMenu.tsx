import { EllipsisVertical, Pencil, Trash2 } from "lucide-react";
import { type RefObject, useRef } from "react";

import { isInTextBox } from "../lib/textBoxFocus.ts";
import type { MenuEntry } from "./ui/menu-entry.tsx";
import { PopMenu } from "./ui/pop-menu.tsx";

/** What the writer of a message chooses in its menu, and the button that opens it. */
export interface OwnMessageActions {
  readonly buttonRef: RefObject<HTMLButtonElement | null>;
  readonly onEdit: () => void;
  readonly onDelete: () => void;
}

/** What only the writer of a message can do with it. */
export function OwnMessageMenu(
  props: OwnMessageActions & {
    readonly buttonClass: string;
  },
) {
  const { buttonRef } = props;
  const isDeletingRef = useRef(false);
  const items: ReadonlyArray<MenuEntry> = [
    {
      type: "item",
      id: "edit",
      label: "Edit",
      icon: <Pencil size={15} strokeWidth={1.7} />,
      onSelect: props.onEdit,
    },
    {
      type: "item",
      id: "delete",
      label: "Delete",
      icon: <Trash2 size={15} strokeWidth={1.7} />,
      danger: true,
      onSelect: () => {
        isDeletingRef.current = true;
        props.onDelete();
      },
    },
  ];
  return (
    <PopMenu
      label="Your message"
      widthClass="w-[150px]"
      items={items}
      finalFocus={() => (isDeletingRef.current || isInTextBox() ? null : buttonRef.current)}
      trigger={
        <button
          ref={buttonRef}
          type="button"
          aria-label="More"
          title="More"
          onClick={() => {
            isDeletingRef.current = false;
          }}
          className={props.buttonClass}
        >
          <EllipsisVertical size={17} strokeWidth={1.6} />
        </button>
      }
    />
  );
}
