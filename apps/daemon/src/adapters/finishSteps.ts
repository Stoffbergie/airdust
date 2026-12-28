// @effect-diagnostics nodeBuiltinImport:off
import * as NodeTimersPromises from "node:timers/promises";

/**
 * Runs steps to their result, answering waiting requests in between. Returns nothing when they had
 * to stop before the end.
 */
export async function finishSteps<Result>(
  steps: Generator<void, Result>,
  shouldStop: () => boolean,
): Promise<Result | undefined> {
  let step = steps.next();
  while (step.done !== true) {
    await NodeTimersPromises.setImmediate();
    if (shouldStop()) return undefined;
    step = steps.next();
  }
  return step.value;
}
