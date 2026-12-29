// @effect-diagnostics nodeBuiltinImport:off
import type * as NodeHttp from "node:http";

import { drawPlaceMap, type PlaceMapWish } from "../adapters/places/placeMap.ts";
import {
  EVERYBODY,
  keepFile,
  type KeptFilesSource,
  openKeptFile,
  readKeptFile,
  readKeptFileClearCount,
} from "../store/keptFiles.ts";
import type { Connectivity } from "./Connectivity.ts";
import { writeIconResponse } from "./senderIconHttp.ts";

export interface PlaceMapSource extends KeptFilesSource {
  readonly connectivity: Pick<Connectivity, "isOffline">;
}

const MAP_TYPE = "image/jpeg";
const MAX_WORDS_LENGTH = 300;

const runningMaps = new Map<string, Promise<Uint8Array | undefined>>();

function readWish(params: URLSearchParams): PlaceMapWish | undefined {
  const isDark = params.get("appearance") === "dark";
  const [latitude, longitude] = (params.get("position") ?? "").split(",").map(Number);
  if (Number.isFinite(latitude) && Number.isFinite(longitude)) {
    return { latitude, longitude, isDark };
  }
  const words = params.get("words")?.trim() ?? "";
  return words === "" || words.length > MAX_WORDS_LENGTH ? undefined : { words, isDark };
}

async function findMap(
  source: PlaceMapSource,
  wish: PlaceMapWish,
): Promise<Uint8Array | undefined> {
  const place = { source, owner: EVERYBODY, name: `place map ${JSON.stringify(wish)}` };
  const kept = await openKeptFile(place);
  if (kept !== undefined) return readKeptFile(kept);
  if (source.connectivity.isOffline()) return undefined;
  const clearCount = readKeptFileClearCount(place);
  const bytes = await drawPlaceMap(wish);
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
  const running = runningMaps.get(key) ?? findMap(source, wish);
  runningMaps.set(key, running);
  const bytes = await running.catch(() => undefined).finally(() => runningMaps.delete(key));
  writeIconResponse(res, bytes === undefined ? "unanswered" : { contentType: MAP_TYPE, bytes });
}
