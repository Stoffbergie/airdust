// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const INBOX_PATH_PATTERN = /(?:^|\/)inbox(?:\.mbox)?$/i;

/** Whether a decoded Apple Mail mailbox path is an inbox, at the top level or nested. */
export function isInboxPath(decodedPath: string): boolean {
  return INBOX_PATH_PATTERN.test(decodedPath);
}

export function decodeUrlSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** Folder below the version root where Apple Mail keeps the messages of a mailbox URL. */
export function mailboxDirectory(mailboxUrl: string): string {
  const segments = mailboxUrl
    .replace(/^[a-z0-9+.-]+:\/\//i, "")
    .split("/")
    .filter((segment) => segment.length > 0)
    .map(decodeUrlSegment);
  const [account = "", ...folders] = segments;
  return NodePath.join(
    account,
    ...folders.map((name) => (name.endsWith(".mbox") ? name : `${name}.mbox`)),
  );
}

/** Locates the highest `V<N>/MailData/Envelope Index` under a Mail root directory. */
export function findEnvelopeIndex(
  mailRoot = NodePath.join(NodeOS.homedir(), "Library", "Mail"),
): { readonly versionRoot: string; readonly indexPath: string } | undefined {
  let entries: Array<string>;
  try {
    if (!NodeFS.existsSync(mailRoot)) return undefined;
    entries = NodeFS.readdirSync(mailRoot);
  } catch {
    return undefined;
  }
  const versions = entries
    .map((name) => {
      const match = /^V(\d+)$/.exec(name);
      return match !== null ? { name, num: Number(match[1]) } : undefined;
    })
    .filter(
      (entry): entry is { readonly name: string; readonly num: number } => entry !== undefined,
    )
    .sort((a, b) => b.num - a.num);

  for (const version of versions) {
    const versionRoot = NodePath.join(mailRoot, version.name);
    const indexPath = NodePath.join(versionRoot, "MailData", "Envelope Index");
    if (NodeFS.existsSync(indexPath)) return { versionRoot, indexPath };
  }
  return undefined;
}

/** Computes Apple Mail's on-disk `.emlx` path using reversed thousands directory segments. */
export function resolveEmlxPath(options: {
  readonly versionRoot: string;
  readonly mailboxRelPath: string;
  readonly storeUuid: string;
  readonly rowId: number;
}): string | undefined {
  const thousands = Math.floor(options.rowId / 1000);
  const digits = thousands > 0 ? String(thousands).split("").reverse() : [];
  const messagesDir = NodePath.join(
    options.versionRoot,
    options.mailboxRelPath,
    options.storeUuid,
    "Data",
    ...digits,
    "Messages",
  );
  const full = NodePath.join(messagesDir, `${String(options.rowId)}.emlx`);
  if (NodeFS.existsSync(full)) return full;
  const partial = NodePath.join(messagesDir, `${String(options.rowId)}.partial.emlx`);
  return NodeFS.existsSync(partial) ? partial : undefined;
}

/** Changes whenever Apple Mail has written to its index. */
export function readIndexFileStamp(indexPath: string): string {
  const part = (path: string): string => {
    const stat = NodeFS.statSync(path, { throwIfNoEntry: false });
    return stat === undefined ? "none" : `${String(stat.mtimeMs)}:${String(stat.size)}`;
  };
  return `${part(indexPath)}|${part(`${indexPath}-wal`)}`;
}

export function readIndexWrittenAt(indexPath: string): number {
  const times = [indexPath, `${indexPath}-wal`].map(
    (path) => NodeFS.statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0,
  );
  return Math.max(...times);
}
