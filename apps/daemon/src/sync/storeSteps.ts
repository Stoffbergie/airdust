// @effect-diagnostics nodeBuiltinImport:off
import * as NodeTimersPromises from "node:timers/promises";

import type { StoreDb } from "../store/StoreDb.ts";

/**
 * Lets the daemon answer requests in between. Writing the search entries and the commit come on top
 * of this, and take about as long again.
 */
const STEP_BUDGET_MS = 15;

/** Handles items in transactions of about one step each, and pauses after every one. */
export function* inSteps<T>(
  store: StoreDb,
  items: Iterable<T>,
  handle: (item: T) => void,
): Generator<void, void> {
  const iterator = items[Symbol.iterator]();
  let next = iterator.next();
  while (next.done !== true) {
    store.transaction(() => {
      const stepEnd = performance.now() + STEP_BUDGET_MS;
      while (next.done !== true && performance.now() < stepEnd) {
        handle(next.value);
        next = iterator.next();
      }
    });
    yield;
  }
}

/** Runs steps one after the other until they should stop, and answers waiting requests between. */
export async function runSteps(
  steps: Iterable<void>,
  shouldStop: () => boolean = () => false,
  onStep?: () => void,
): Promise<void> {
  for (const _ of steps) {
    await NodeTimersPromises.setImmediate();
    if (shouldStop()) return;
    onStep?.();
  }
}
