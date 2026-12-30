/**
 * A failure Airdust foresaw, whose message tells the person what happened or what to do. Every other
 * error is a fault of Airdust, which the window offers to report.
 */
export class KnownFailure extends Error {
  override readonly name = "KnownFailure";
}

/** Reads a failure from the ones that are known, or else says that this one is not. */
export function toFailure(
  known: string | undefined,
  fallback: string,
  options?: ErrorOptions,
): Error {
  return known === undefined
    ? new Error(fallback, options)
    : new KnownFailure(known, options);
}

/** What an answer carries when a request failed. */
export interface FailureAnswer {
  readonly ok: false;
  readonly error: string;
  readonly isKnown: boolean;
}

/** Puts an error in an answer, with whether it was foreseen. */
export function toFailureAnswer(error: unknown, fallback: string): FailureAnswer {
  return {
    ok: false,
    error: error instanceof Error ? error.message : fallback,
    isKnown: error instanceof KnownFailure,
  };
}
