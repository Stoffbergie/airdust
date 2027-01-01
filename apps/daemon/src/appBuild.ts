/** Set while building. Running from source leaves it as it is, so there is nothing to read then. */
declare const AIRDUST_BUILD: string | undefined;

/**
 * Which build of its version this is, as the number of changes since that version and the commit,
 * like `57.c64b1eeb8`. A public version has none.
 */
export const APP_BUILD: string | undefined =
  typeof AIRDUST_BUILD === "string" && AIRDUST_BUILD !== "" ? AIRDUST_BUILD : undefined;
