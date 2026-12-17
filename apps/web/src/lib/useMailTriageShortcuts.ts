import { useEffect, useRef } from "react";

interface MailTriageShortcutOptions {
  readonly enabled: boolean;
  readonly isFolderRow: boolean;
  readonly isSettledOrSnoozed: boolean;
  readonly onSettle: () => void;
  readonly onArchive: () => void;
  readonly onOpenSnooze: () => void;
  readonly onToggleFlag: () => void;
  readonly onForward: () => void;
  readonly onCopyRef: () => void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT";
}

function resolveShortcutAction(
  curr: MailTriageShortcutOptions,
  key: string,
): (() => void) | undefined {
  if (key === "f") return curr.onForward;
  if (key === "c") return curr.onCopyRef;
  if (curr.isFolderRow) return undefined;
  const triageMap: Record<string, (() => void) | undefined> = {
    e: curr.isSettledOrSnoozed ? undefined : curr.onSettle,
    a: curr.onArchive,
    h: curr.onOpenSnooze,
    s: curr.onToggleFlag,
  };
  return triageMap[key];
}

/** Binds single-key mail triage shortcuts matching the action header tooltip hints. */
export function useMailTriageShortcuts(options: MailTriageShortcutOptions): void {
  const ref = useRef(options);
  useEffect(() => {
    ref.current = options;
  }, [options]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const curr = ref.current;
      if (!curr.enabled || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableTarget(event.target)) return;
      if (document.querySelector('[role="dialog"], [role="menu"]') !== null) return;
      const action = resolveShortcutAction(curr, event.key.toLowerCase());
      if (action !== undefined) {
        event.preventDefault();
        action();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
