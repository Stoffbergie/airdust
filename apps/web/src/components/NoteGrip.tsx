import { type RefObject, useEffect } from "react";

import type { NoteReminders } from "../lib/notes/noteReminders.ts";
import type { NoteWriting } from "../lib/notes/noteWriting.ts";
import type { useLineDragging } from "../lib/notes/useLineDragging.ts";
import { NoteLineTime } from "./NoteLineTime.tsx";
import { Icon } from "./ui/icon.tsx";

interface NoteGripProps {
  readonly dragging: ReturnType<typeof useLineDragging>;
  readonly writingRef: RefObject<NoteWriting | null>;
  readonly reminders: NoteReminders;
}

/**
 * What stands next to the line under the mouse: the dots to drag it to another place, and a time
 * for something to do. Keys move a line too, see `noteInput`.
 */
export function NoteGrip({ dragging, writingRef, reminders }: NoteGripProps) {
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
  return (
    <>
      {grip !== undefined && (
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
          <Icon name="grip" size="small" />
        </button>
      )}
      <NoteLineTime
        line={isDragging ? undefined : grip}
        writingRef={writingRef}
        reminders={reminders}
      />
      {dropTop !== undefined && (
        <div
          style={{ top: dropTop }}
          className="pointer-events-none absolute right-6 left-6 z-10 -mt-px h-0.5 rounded-full bg-accent"
        />
      )}
    </>
  );
}
