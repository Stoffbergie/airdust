// @effect-diagnostics globalDate:off
import { type RefObject, useEffect, useState } from "react";

import { type FileStart, readFileStart, type StartedFile } from "./fileText.ts";

const MAX_KEPT = 200;
/** How long a start is shown as it was before the file is read again. */
const KEPT_FOR_MS = 10 * 60_000;
/** How long a file that could not be read, or has nothing to show, is left alone. */
const FAILED_FOR_MS = 60_000;
/** Scrolling past a file does not read it. */
const REST_MS = 100;
const NEAR_VIEW = { scrollMargin: "600px 0px" };

/** What was read of a file, with no start when it has nothing to show. */
interface ReadStart {
  readonly start: FileStart | undefined;
  readonly readAtMs: number;
}

const keptStarts = new Map<string, ReadStart>();
const runningReads = new Map<string, Promise<ReadStart | undefined>>();

function findKeptStart(key: string): ReadStart | undefined {
  const kept = keptStarts.get(key);
  if (kept === undefined) return undefined;
  const maxAgeMs = kept.start === undefined ? FAILED_FOR_MS : KEPT_FOR_MS;
  return Date.now() - kept.readAtMs < maxAgeMs ? kept : undefined;
}

function keepStart(key: string, read: ReadStart): void {
  keptStarts.delete(key);
  keptStarts.set(key, read);
  const [oldestKey] = keptStarts.keys();
  if (keptStarts.size > MAX_KEPT && oldestKey !== undefined) keptStarts.delete(oldestKey);
}

/**
 * Reads the start of a file once, however many wait for it, and keeps it when nobody does. Gives
 * nothing, and keeps nothing, when the file could not be read this time.
 */
function readOnce(key: string, file: StartedFile): Promise<ReadStart | undefined> {
  const running = runningReads.get(key);
  if (running !== undefined) return running;
  const read = readFileStart(file)
    .then((start) => {
      const kept = { start, readAtMs: Date.now() };
      keepStart(key, kept);
      return kept;
    })
    .catch(() => undefined)
    .finally(() => runningReads.delete(key));
  runningReads.set(key, read);
  return read;
}

/** Calls `onRest` when an element stays near what is on screen for a moment, after `waitMs`. */
function watchNearView(element: Element, onRest: () => void, waitMs: number): () => void {
  let timer = window.setTimeout(() => observer.observe(element), waitMs);
  const observer = new IntersectionObserver((entries) => {
    window.clearTimeout(timer);
    if (entries.at(-1)?.isIntersecting === true) timer = window.setTimeout(onRest, REST_MS);
  }, NEAR_VIEW);
  return () => {
    observer.disconnect();
    window.clearTimeout(timer);
  };
}

/**
 * The start of a file, read once `ref` comes near what is on screen, and tried again there after a
 * failure. `wasKept` says that it was known from the first moment, so nothing has to be held free.
 */
export function useFileStart(file: StartedFile, ref: RefObject<Element | null>) {
  const { itemId, partId, isTable } = file;
  const key = `${itemId} ${partId}`;
  const [kept] = useState(() => findKeptStart(key));
  const [read, setRead] = useState(kept);
  const [failureCount, setFailureCount] = useState(0);
  const isRead = read !== undefined;
  useEffect(() => {
    if (ref.current === null || isRead) return;
    let isGone = false;
    const load = () =>
      void readOnce(key, { itemId, partId, isTable }).then((next) => {
        if (isGone) return;
        if (next === undefined) setFailureCount((count) => count + 1);
        else setRead(next);
      });
    const waitMs = failureCount === 0 ? 0 : FAILED_FOR_MS;
    const stopWatching = watchNearView(ref.current, load, waitMs);
    return () => {
      isGone = true;
      stopWatching();
    };
  }, [ref, key, itemId, partId, isTable, isRead, failureCount]);
  return {
    start: read?.start,
    hasFailed: isRead ? read.start === undefined : failureCount > 0,
    wasKept: kept !== undefined,
  };
}
