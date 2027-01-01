// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const PART_ID_RE = /^\d+(?:\.\d+)*$/;

function isInside(folder: string, candidate: string): boolean {
  return candidate.startsWith(`${folder}${NodePath.sep}`);
}

/**
 * Finds the file Apple Mail saved for a part it left out of the message file:
 * `Attachments/<message>/<part>/<name>` next to the `Messages` folder.
 */
export function findAttachmentSidecar(
  emlxPath: string,
  { partId, filename }: { readonly partId: string; readonly filename: string },
): string | undefined {
  const messageId = /^\d+/.exec(NodePath.basename(emlxPath))?.[0];
  if (messageId === undefined || !PART_ID_RE.test(partId)) return undefined;
  const root = NodePath.resolve(NodePath.dirname(emlxPath), "..", "Attachments");
  try {
    const partFolder = NodePath.join(root, messageId, partId);
    const names = NodeFS.readdirSync(partFolder, { withFileTypes: true })
      .filter((entry) => !entry.isDirectory() && !entry.name.startsWith("."))
      .map((entry) => entry.name);
    const expected = names.find((entry) => entry.normalize() === filename.normalize());
    const name = expected ?? (names.length === 1 ? names[0] : undefined);
    if (name === undefined) return undefined;
    const file = NodeFS.realpathSync(NodePath.join(partFolder, name));
    const isSafe = isInside(NodeFS.realpathSync(root), file) && NodeFS.statSync(file).isFile();
    return isSafe ? file : undefined;
  } catch {
    return undefined;
  }
}
