// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { whatsAppPath } from "./whatsappFolder.ts";

/** Finds a file WhatsApp keeps, or nothing when it is not on this Mac or not one of its own. */
export function findKeptFile(relativePath: string): string | undefined {
  const root = whatsAppPath();
  const path = NodePath.resolve(root, relativePath);
  if (!path.startsWith(root + NodePath.sep)) return undefined;
  return NodeFS.statSync(path, { throwIfNoEntry: false })?.isFile() === true ? path : undefined;
}
