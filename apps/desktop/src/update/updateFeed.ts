// @effect-diagnostics nodeBuiltinImport:off globalFetch:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as Electron from "electron";

const FEED_URL =
  "https://github.com/Stoffbergie/airdust/releases/latest/download/Airdust-update.json";
const FEED_TIMEOUT_MS = 10_000;
const VERSION = /^\d+\.\d+\.\d+$/;

interface UpdatePack {
  readonly from: string;
  readonly url: string;
}

/** A public version, and how many changes Airdust had had by then. */
export interface Release {
  readonly version: string;
  readonly changes: number;
  readonly image: string;
  /** Only what changed since one earlier version. */
  readonly packs: ReadonlyArray<UpdatePack>;
}

function isNewerVersion(version: string, than: string): boolean {
  return version.localeCompare(than, "en", { numeric: true }) > 0;
}

/** The build writes this down. Without it, nobody knows whether a release is newer than this copy. */
function countOwnChanges(): number | undefined {
  const packaged = NodePath.join(Electron.app.getAppPath(), "package.json");
  const { changes } = JSON.parse(NodeFS.readFileSync(packaged, "utf8")) as {
    readonly changes?: unknown;
  };
  return typeof changes === "number" ? changes : undefined;
}

function isUpdatePack(pack: unknown): pack is UpdatePack {
  const { from, url } = (pack ?? {}) as Partial<Record<keyof UpdatePack, unknown>>;
  return typeof from === "string" && typeof url === "string" && url.startsWith("https://");
}

function readPacks(packs: unknown): ReadonlyArray<UpdatePack> {
  return Array.isArray(packs) ? packs.filter(isUpdatePack) : [];
}

export function readRelease(feed: unknown): Release {
  const { version, changes, image, packs } = (feed ?? {}) as Partial<
    Record<keyof Release, unknown>
  >;
  const isComplete =
    typeof version === "string" && typeof changes === "number" && typeof image === "string";
  if (!isComplete || !VERSION.test(version) || !image.startsWith("https://")) {
    throw new Error("The list of versions cannot be read.");
  }
  return { version, changes, image, packs: readPacks(packs) };
}

/**
 * A build between two versions can have a lower version than a release and still be newer, so its
 * number of changes counts as well.
 */
export function isNewerThanThisApp(release: Release): boolean {
  const ownChanges = countOwnChanges();
  if (ownChanges === undefined || release.changes <= ownChanges) return false;
  return isNewerVersion(release.version, Electron.app.getVersion());
}

/** The newest public version. Asks for the same file whoever asks, and sends nothing along. */
export async function findNewestRelease(): Promise<Release> {
  const response = await fetch(process.env["AIRDUST_UPDATE_URL"] ?? FEED_URL, {
    headers: { "user-agent": "Airdust" },
    signal: AbortSignal.timeout(FEED_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`The list of versions answered ${String(response.status)}.`);
  return readRelease(await response.json());
}
