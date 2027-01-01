import {
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import type { NoteBlockKind } from "@airdust/contracts";

import { IconButton } from "../../../ui/controls/icon-button.tsx";
import { Icon, type IconName } from "../../../ui/icons/icon.tsx";
import { SourceBrandIcon } from "../../../ui/icons/source-brand-icon.tsx";
import { PopMenu } from "../../../ui/popups/pop-menu.tsx";
import { TURN_CHOICES } from "../insert/noteKindChoices.ts";
import { NoteLinkInput } from "../insert/NoteLinkInput.tsx";
import { watchNearText } from "../insert/placeNearText.ts";
import type { SelectedLook } from "./noteLook.ts";
import type { SpanFormat } from "./spanEdits.ts";

const FORMAT_BUTTONS: ReadonlyArray<{
  readonly format: SpanFormat;
  readonly label: string;
  readonly icon: IconName;
}> = [
  { format: "bold", label: "Bold", icon: "bold" },
  { format: "italic", label: "Italic", icon: "italic" },
  { format: "underline", label: "Underline", icon: "underline" },
  { format: "strike", label: "Strikethrough", icon: "strikethrough" },
  { format: "highlight", label: "Highlight", icon: "highlight" },
];

interface NoteToolbarProps {
  readonly look: SelectedLook;
  /** The selected words. */
  readonly range: Range;
  readonly onFormat: (format: SpanFormat) => void;
  readonly onTurn: (kind: NoteBlockKind) => void;
  readonly onLink: (address: string) => void;
  readonly onRemind: () => void;
  readonly onLeave: () => void;
}

function moveFocus(event: KeyboardEvent<HTMLElement>, onLeave: () => void): void {
  const buttons = [...event.currentTarget.querySelectorAll<HTMLElement>("button")];
  const index = buttons.findIndex((button) => button === document.activeElement);
  if (index === -1) return;
  const step = event.key === "ArrowRight" ? 1 : -1;
  if (event.key === "Escape") onLeave();
  else if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
    buttons.at((index + step) % buttons.length)?.focus();
  } else return;
  event.preventDefault();
  event.stopPropagation();
}

function TurnIntoMenu({
  kind,
  kindName,
  barRef,
  onTurn,
}: {
  readonly kind: NoteBlockKind;
  readonly kindName: string;
  readonly barRef: RefObject<HTMLDivElement | null>;
  readonly onTurn: (kind: NoteBlockKind) => void;
}) {
  return (
    <PopMenu
      label="Turn into"
      align="start"
      reselect
      finalFocus={() =>
        barRef.current?.offsetParent?.querySelector<HTMLElement>(".note-body") ?? null
      }
      trigger={
        <button
          type="button"
          aria-label={`Turn into, now ${kindName}`}
          className="flex h-[30px] cursor-pointer items-center gap-1.5 rounded-[8px] px-[9px] font-medium hover:bg-soft aria-expanded:bg-soft"
        >
          {kindName}
          <Icon name="chevron-down" size="tiny" className="text-ink-muted" />
        </button>
      }
      items={TURN_CHOICES.map(({ id, label, icon }) => ({
        type: "item",
        id,
        label,
        icon: <Icon name={icon} />,
        isChosen: id === kind,
        onSelect: () => onTurn(id),
      }))}
    />
  );
}

function RemindMeButton({
  isPressed,
  onClick,
}: {
  readonly isPressed: boolean;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={isPressed}
      onClick={onClick}
      className="flex h-[30px] cursor-pointer items-center gap-1.5 rounded-[8px] px-[9px] font-medium whitespace-nowrap text-ink hover:bg-soft aria-pressed:bg-soft"
    >
      <SourceBrandIcon kind="reminders" size={15} />
      Remind me
    </button>
  );
}

/** What can be done with selected words, shown above them. */
export function NoteToolbar({ look, range, ...actions }: NoteToolbarProps) {
  const { onFormat, onTurn, onLink, onRemind, onLeave } = actions;
  const barRef = useRef<HTMLDivElement>(null);
  const [isLinking, setIsLinking] = useState(false);
  const kindName = TURN_CHOICES.find(({ id }) => id === look.kind)?.label;
  useLayoutEffect(
    () =>
      barRef.current === null
        ? undefined
        : watchNearText(barRef.current, { near: range, side: "above" }),
    [range],
  );
  useEffect(() => {
    const press = (event: globalThis.KeyboardEvent) => {
      if (!event.altKey || event.key !== "F10") return;
      event.preventDefault();
      barRef.current?.querySelector("button")?.focus();
    };
    document.addEventListener("keydown", press);
    return () => document.removeEventListener("keydown", press);
  }, []);
  return (
    <div
      ref={barRef}
      role="toolbar"
      aria-label="Format"
      tabIndex={-1}
      onKeyDown={(event) => moveFocus(event, onLeave)}
      onMouseDown={(event) => {
        if (!(event.target instanceof HTMLInputElement)) event.preventDefault();
      }}
      className="airdust-pop airdust-popover-enter absolute z-20 flex h-10 items-center gap-px px-[5px] text-[13.5px] whitespace-nowrap"
    >
      {isLinking ? (
        <NoteLinkInput
          address={look.href ?? ""}
          onLink={(address) => {
            setIsLinking(false);
            onLink(address);
          }}
          onLeave={() => {
            setIsLinking(false);
            onLeave();
          }}
        />
      ) : (
        <>
          {kindName !== undefined && (
            <>
              <TurnIntoMenu kind={look.kind} kindName={kindName} barRef={barRef} onTurn={onTurn} />
              {look.canFormat && <span className="mx-[5px] h-[18px] w-px bg-hairline-strong" />}
            </>
          )}
          {look.canFormat && (
            <>
              {FORMAT_BUTTONS.map(({ format, label, icon }) => (
                <IconButton
                  key={format}
                  label={label}
                  isPressed={look.formats.has(format)}
                  onClick={() => onFormat(format)}
                >
                  <Icon name={icon} />
                </IconButton>
              ))}
              <IconButton
                label="Link"
                isPressed={look.href !== undefined}
                onClick={() => setIsLinking(true)}
              >
                <Icon name="link" />
              </IconButton>
              <span className="mx-[5px] h-[18px] w-px bg-hairline-strong" />
              <RemindMeButton isPressed={look.hasReminder} onClick={onRemind} />
            </>
          )}
        </>
      )}
    </div>
  );
}
