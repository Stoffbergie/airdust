import * as Schema from "effect/Schema";

/** Signals a transient icon fetch failure that should retry later without clearing cached icons. */
export class TemporaryPictureError extends Schema.TaggedError<TemporaryPictureError>()(
  "TemporaryPictureError",
  {},
) {}

/** Hoisted schema guard for `TemporaryPictureError`. */
export const isTemporaryPictureError = Schema.is(TemporaryPictureError);
