// @effect-diagnostics extendsNativeError:off
/**
 * A failure Airdust foresaw, whose message tells the person what happened or what to do. Every
 * other error is a fault of Airdust, which the window offers to report.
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
  return known === undefined ? new Error(fallback, options) : new KnownFailure(known, options);
}

/** Refuses to go on, in words for the person. */
export function refuse(message: string): never {
  throw new KnownFailure(message);
}

/** Refuses to go on, in words for the person, unless something holds. */
export function requireThat(isMet: boolean, message: string): asserts isMet {
  if (!isMet) refuse(message);
}

/** What an answer carries when a request failed. */
export interface FailureAnswer {
  readonly ok: false;
  readonly error: string;
  readonly isKnown: boolean;
}

/** Reads the error of an answer that failed, foreseen or not as it says. */
export function readFailure(
  answer: { readonly error?: string | undefined; readonly isKnown?: boolean | undefined },
  fallback: string,
): Error {
  const { error, isKnown = false } = answer;
  return toFailure(isKnown ? error : undefined, error ?? fallback);
}

/** Puts an error in an answer, with whether it was foreseen. */
export function toFailureAnswer(error: unknown, fallback: string): FailureAnswer {
  return {
    ok: false,
    error: error instanceof Error ? error.message : fallback,
    isKnown: error instanceof KnownFailure,
  };
}
