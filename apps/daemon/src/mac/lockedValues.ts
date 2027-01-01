// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";

/** Tells locked values apart from earlier ones without keeping them, or is "" when there are none. */
export function tagLockedValues(values: ReadonlyArray<Uint8Array>): string {
  if (values.length === 0) return "";
  const hash = NodeCrypto.createHash("sha256");
  for (const value of values) hash.update(value);
  return hash.digest("hex");
}
