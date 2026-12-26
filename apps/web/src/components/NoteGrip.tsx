import { GripVertical } from "lucide-react";
import { useEffect } from "react";

import type { useLineDragging } from "../lib/notes/useLineDragging.ts";

interface NoteGripProps {
  readonly dragging: ReturnType<typeof useLineDragging>;
}

/** The dots next to a line, to drag it to another place. Keys move a line too, see `noteInput`. */
export function NoteGrip({ dragging }: NoteGripProps) {
  const { grip, dropTop, isDragging, start, drag, drop, cancel } = dragging;
  useEffect(() => {
    if (!isDragging) return undefined;
    const press = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      cancel();
    };
    document.addEventListener("keydown", press, { capture: true });
    return () => document.removeEventListener("keydown", press, { capture: true });
  }, [isDragging, cancel]);
  if (grip === undefined) return null;
  return (
    <>
      <button
        type="button"
        aria-label="Drag to move"
        tabIndex={-1}
        onPointerDown={start}
        onPointerMove={drag}
        onPointerUp={drop}
        onPointerCancel={cancel}
        style={{ top: grip.top }}
        className="absolute left-[3px] z-10 flex h-6 w-[18px] cursor-grab touch-none items-center justify-center rounded-[6px] text-ink-muted hover:bg-[color-mix(in_oklab,var(--ink)_7%,transparent)] active:cursor-grabbing"
      >
        <GripVertical size={14} strokeWidth={2} />
      </button>
      {dropTop !== undefined && (
        <div
          style={{ top: dropTop }}
          className="pointer-events-none absolute right-6 left-6 z-10 -mt-px h-0.5 rounded-full bg-accent"
        />
      )}
    </>
  );
}
