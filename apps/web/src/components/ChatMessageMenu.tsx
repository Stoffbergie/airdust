import { EllipsisVertical, Pencil, Text, Trash2 } from "lucide-react";
import { type RefObject, useRef } from "react";

import { isInTextBox } from "../lib/textBoxFocus.ts";
import { listAgentCopyEntries } from "./AgentCopyButton.tsx";
import type { MenuEntry } from "./ui/menu-entry.tsx";
import { PopMenu } from "./ui/pop-menu.tsx";

/** What the writer of a message chooses in its menu, and the button that opens it. */
export interface OwnMessageActions {
  readonly buttonRef: RefObject<HTMLButtonElement | null>;
  readonly onEdit: () => void;
  readonly onDelete: () => void;
}

/** Whether a message is shown as it was sent, for one that Airdust tidied. */
export interface MessageWording {
  readonly isAsSent: boolean;
  readonly onToggle: () => void;
}

function toWordingEntry({ isAsSent, onToggle }: MessageWording): MenuEntry {
  return {
    type: "item",
    id: "wording",
    label: isAsSent ? "Show tidied" : "Show as sent",
    icon: <Text size={15} strokeWidth={1.7} />,
    onSelect: onToggle,
  };
}

/** What else can be done with a message: seeing it as sent, copying it, and changing your own. */
export function ChatMessageMenu(props: {
  readonly messageId: string;
  readonly own: OwnMessageActions | undefined;
  readonly wording: MessageWording | undefined;
  readonly buttonClass: string;
}) {
  const { own, wording } = props;
  const plainButtonRef = useRef<HTMLButtonElement>(null);
  const buttonRef = own?.buttonRef ?? plainButtonRef;
  const isDeletingRef = useRef(false);
  const wordingItems = wording === undefined ? [] : [toWordingEntry(wording)];
  const ownItems: ReadonlyArray<MenuEntry> =
    own === undefined
      ? []
      : [
          {
            type: "item",
            id: "edit",
            label: "Edit",
            icon: <Pencil size={15} strokeWidth={1.7} />,
            onSelect: own.onEdit,
          },
          {
            type: "item",
            id: "delete",
            label: "Delete",
            icon: <Trash2 size={15} strokeWidth={1.7} />,
            danger: true,
            onSelect: () => {
              isDeletingRef.current = true;
              own.onDelete();
            },
          },
        ];
  return (
    <PopMenu
      label="Message"
      widthClass="w-[212px]"
      items={[...wordingItems, ...listAgentCopyEntries(props.messageId), ...ownItems]}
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
