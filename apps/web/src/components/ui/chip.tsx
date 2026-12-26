import { X } from "lucide-react";
import type { ReactNode } from "react";

const SHAPE_CLASSES = {
  person: "rounded-[17px] pl-1",
  thing: "rounded-[10px] pl-2.5",
};

/** Something that was added: a person as a pill with a face, a file or a place as a soft block. */
export function Chip(props: {
  readonly shape: keyof typeof SHAPE_CLASSES;
  readonly picture?: ReactNode;
  readonly title?: string | undefined;
  readonly removeLabel?: string | undefined;
  /** Makes the name a button, for something that can be opened. */
  readonly onOpen?: (() => void) | undefined;
  readonly onRemove?: (() => void) | undefined;
  readonly children: ReactNode;
}) {
  const nameClass = "flex min-w-0 items-center gap-2 truncate";
  return (
    <span
      title={props.title}
      className={`inline-flex h-[34px] max-w-full min-w-0 items-center gap-[7px] bg-soft pr-2.5 text-[13.5px] font-medium text-ink ${SHAPE_CLASSES[props.shape]}`}
    >
      {props.picture !== undefined && (
        <span className="inline-flex shrink-0 text-ink-muted">{props.picture}</span>
      )}
      {props.onOpen === undefined ? (
        <span className={nameClass}>{props.children}</span>
      ) : (
        <button type="button" onClick={props.onOpen} className={`${nameClass} cursor-pointer`}>
          {props.children}
        </button>
      )}
      {props.onRemove !== undefined && (
        <button
          type="button"
          onClick={props.onRemove}
          aria-label={props.removeLabel ?? "Remove"}
          className="-mr-1 inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-ink-muted hover:bg-soft-strong hover:text-ink"
        >
          <X size={12} strokeWidth={2.4} aria-hidden="true" />
        </button>
      )}
    </span>
  );
}
