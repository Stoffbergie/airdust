// @effect-diagnostics nodeBuiltinImport:off
import type * as NodeHttp from "node:http";

import type { Connectivity } from "../../sync/Connectivity.ts";
import {
  EVERYBODY,
  keepFile,
  type KeptFilesSource,
  openKeptFile,
  readKeptFile,
  readKeptFileClearCount,
} from "../files/store/keptFiles.ts";
import { writeIconResponse } from "../people/senderIconHttp.ts";
import { drawPlaceMap, type PlaceMapWish } from "./placeMap.ts";

export interface PlaceMapSource extends KeptFilesSource {
  readonly connectivity: Pick<Connectivity, "isOffline">;
}

const MAP_TYPE = "image/jpeg";
const MAX_WORDS_LENGTH = 300;

interface RunningMap {
  readonly bytes: Promise<Uint8Array | undefined>;
  /** Everyone who asked for it, some of whom may have left by the time it is drawn. */
  readonly answers: Array<NodeHttp.ServerResponse>;
}

const runningMaps = new Map<string, RunningMap>();

function readWish(params: URLSearchParams): PlaceMapWish | undefined {
  const isDark = params.get("appearance") === "dark";
  const [latitude, longitude] = (params.get("position") ?? "").split(",").map(Number);
  const hasPosition = Number.isFinite(latitude) && Number.isFinite(longitude);
  const words = params.get("words")?.trim() ?? "";
  if (words.length > MAX_WORDS_LENGTH) return undefined;
  if (words === "") return hasPosition ? { latitude, longitude, isDark } : undefined;
  return hasPosition ? { words, latitude, longitude, isNear: true, isDark } : { words, isDark };
}

async function findMap(
  source: PlaceMapSource,
  wish: PlaceMapWish,
  answers: ReadonlyArray<NodeHttp.ServerResponse>,
): Promise<Uint8Array | undefined> {
  const place = { source, owner: EVERYBODY, name: `place map ${JSON.stringify(wish)}` };
  const kept = await openKeptFile(place);
  if (kept !== undefined) return readKeptFile(kept);
  if (source.connectivity.isOffline()) return undefined;
  const clearCount = readKeptFileClearCount(place);
  const isWanted = () =>
    !source.connectivity.isOffline() && answers.some((answer) => !answer.destroyed);
  const bytes = await drawPlaceMap(wish, isWanted);
  if (bytes === undefined) return undefined;
  await keepFile(place, { filename: "map", mimeType: MAP_TYPE, bytes }, clearCount);
  return bytes;
}

/** Serves the small map of a place in a message, which is kept on this Mac once it is drawn. */
export async function servePlaceMapHttpRequest(
  source: PlaceMapSource,
  parsedUrl: URL,
  res: NodeHttp.ServerResponse,
): Promise<void> {
  const wish = readWish(parsedUrl.searchParams);
  if (wish === undefined) {
    writeIconResponse(res, "none");
    return;
  }
  const key = JSON.stringify(wish);
  const running = runningMaps.get(key);
  running?.answers.push(res);
  const answers = running?.answers ?? [res];
  const map = running?.bytes ?? findMap(source, wish, answers);
  runningMaps.set(key, { bytes: map, answers });
  const bytes = await map.catch(() => undefined).finally(() => runningMaps.delete(key));
  writeIconResponse(res, bytes === undefined ? "unanswered" : { contentType: MAP_TYPE, bytes });
}
