import { type KeyboardEvent, useEffect, useEffectEvent, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { SearchPreviewView, SearchResultView } from "@airdust/contracts";

import type { SearchRow } from "./searchRows.ts";
import { isCaretAtEnd } from "./typedText.ts";

/** A result with what there is to see of it, or `null` when that is gone. */
export interface ShownPreview {
  readonly key: string;
  readonly result: SearchResultView;
  readonly preview: SearchPreviewView | null;
  readonly hasFailed: boolean;
}

function toResult(row: SearchRow | undefined): SearchResultView | undefined {
  return row?.kind === "result" ? row.result : undefined;
}

function isPreviewKey(event: KeyboardEvent<HTMLInputElement>, isOpen: boolean): boolean {
  if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return false;
  if (event.key === "Tab") return true;
  const isArrow = event.key === "ArrowRight" || (isOpen && event.key === "ArrowLeft");
  return isArrow && isCaretAtEnd(event.currentTarget);
}

function describeKey(isOpen: boolean, hasResult: boolean): string {
  if (isOpen) return "Preview open. Tab closes it.";
  return hasResult ? "Tab opens a preview." : "";
}

function createPreviews() {
  const loads = new Map<string, Promise<ShownPreview>>();
  let loadedRevision = 0;
  return (row: SearchRow | undefined, revision: number): Promise<ShownPreview> | undefined => {
    const result = toResult(row);
    if (row === undefined || result === undefined) return undefined;
    if (revision !== loadedRevision) loads.clear();
    loadedRevision = revision;
    const { key } = row;
    const known = loads.get(key);
    if (known !== undefined) return known;
    const load = callDaemonRpc<SearchPreviewView | null>("search.preview", { result })
      .then((preview) => ({ key, result, preview, hasFailed: false }))
      .catch(() => {
        if (loads.get(key) === load) loads.delete(key);
        return { key, result, preview: null, hasFailed: true };
      });
    loads.set(key, load);
    return load;
  };
}

/**
 * The preview beside the list, closed at first, and the keys that open and close it. Reads the
 * selected result and those next to it, so that the arrow keys never wait, and nothing while it is
 * closed. The last preview stays until the next one is there.
 */
export function useSearchPreview(options: {
  readonly selected: SearchRow | undefined;
  readonly nearby: ReadonlyArray<SearchRow>;
  readonly revision: number;
}) {
  const { selected, nearby, revision } = options;
  const [isOpen, setIsOpen] = useState(false);
  const [load] = useState(createPreviews);
  const [shown, setShown] = useState<ShownPreview>();
  const hasResult = toResult(selected) !== undefined;
  const shownState = isOpen && hasResult ? `${String(revision)}:${selected?.key ?? ""}` : undefined;
  const loadSelected = useEffectEvent(() => load(selected, revision));
  const receive = useEffectEvent((next: ShownPreview) => {
    setShown(next);
    for (const row of nearby) void load(row, revision);
  });

  useEffect(() => {
    if (shownState === undefined) return;
    let isCurrent = true;
    void loadSelected()?.then((next) => {
      if (isCurrent) receive(next);
    });
    return () => {
      isCurrent = false;
    };
  }, [shownState]);

  const toggle = () => setIsOpen(!isOpen);
  return {
    isOpen,
    shown: hasResult ? shown : undefined,
    toggle,
    hint: describeKey(isOpen, hasResult),
    /** Tells whether the key was for the preview. */
    takeKey: (event: KeyboardEvent<HTMLInputElement>): boolean => {
      if ((!isOpen && !hasResult) || !isPreviewKey(event, isOpen)) return false;
      event.preventDefault();
      if (!event.repeat) toggle();
      return true;
    },
  };
}
