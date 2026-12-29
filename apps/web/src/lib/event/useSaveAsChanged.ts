// @effect-diagnostics globalTimers:off
import { useEffect, useRef } from "react";

import type { EventForm } from "./eventForm.ts";
import type { EventFormView } from "./useEventForm.ts";

const TYPING_PAUSE_MS = 500;

function listDifferences(before: EventForm, now: EventForm): Partial<EventForm> {
  const old = new Map(Object.entries(before));
  return Object.fromEntries(
    Object.entries(now).filter(
      ([part, value]) => JSON.stringify(value) !== JSON.stringify(old.get(part)),
    ),
  );
}

/** Hands over what changed soon after each change, and at once when the form is closed. */
export function useSaveAsChanged(
  { form, canSave }: Pick<EventFormView, "form" | "canSave">,
  onSave: (change: Partial<EventForm>) => void,
): { readonly drop: () => void } {
  const savedForm = useRef(form);
  const waiting = useRef<() => void>(undefined);
  const latestSave = useRef(onSave);
  useEffect(() => {
    latestSave.current = onSave;
  });
  useEffect(() => {
    const change = listDifferences(savedForm.current, form);
    if (!canSave || Object.keys(change).length === 0) {
      waiting.current = undefined;
      return;
    }
    const save = () => {
      waiting.current = undefined;
      savedForm.current = form;
      latestSave.current(change);
    };
    waiting.current = save;
    const timer = setTimeout(save, TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [canSave, form]);
  useEffect(() => () => waiting.current?.(), []);
  return {
    drop: () => {
      waiting.current = undefined;
    },
  };
}
