// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import type * as NodeHttp from "node:http";

import { isOpenSite, isPublicPage } from "@airdust/shared/pageLinks";

import { sniffRasterImage } from "../adapters/rasterImage.ts";
import {
  EVERYBODY,
  keepFile,
  type KeptFilesSource,
  openKeptFile,
  readKeptFile,
  readKeptFileClearCount,
} from "../store/keptFiles.ts";
import type { Connectivity } from "./Connectivity.ts";
import { type PageHead, readPageHead } from "./pageHead.ts";
import { fetchPublicFile } from "./publicFetch.ts";
import { writeIconResponse } from "./senderIconHttp.ts";

interface PageSource extends KeptFilesSource {
  readonly connectivity: Pick<Connectivity, "isOffline">;
}

interface PageFile {
  readonly mimeType: string;
  readonly bytes: Uint8Array;
}

const MAX_PAGE_BYTES = 1024 * 1024;
const MAX_PICTURE_BYTES = 2 * 1024 * 1024;
const TRY_AGAIN_AFTER_MS = 30 * 60 * 1000;
const MAX_UNANSWERED = 500;
const NOTHING_TOLD: PageHead = { title: "" };

/** What nobody answered for, and when to ask again. */
const unansweredUntil = new Map<string, number>();

function rememberUnanswered(name: string): void {
  if (unansweredUntil.size >= MAX_UNANSWERED) unansweredUntil.clear();
  unansweredUntil.set(name, Date.now() + TRY_AGAIN_AFTER_MS);
}

/** Finds a file kept on this Mac, or else downloads it and keeps it. */
async function findFile(
  source: PageSource,
  name: string,
  download: () => Promise<PageFile | undefined>,
): Promise<PageFile | undefined> {
  const place = { source, owner: EVERYBODY, name };
  const kept = await openKeptFile(place);
  if (kept !== undefined) return { mimeType: kept.mimeType, bytes: await readKeptFile(kept) };
  const mustWait = (unansweredUntil.get(name) ?? 0) > Date.now();
  if (mustWait || source.connectivity.isOffline()) return undefined;
  const clearCount = readKeptFileClearCount(place);
  const file = await download();
  if (file === undefined) rememberUnanswered(name);
  else await keepFile(place, { filename: "page", ...file }, clearCount);
  return file;
}

/** A page that tells nothing is kept as such, so that its site is not asked again. */
async function downloadHead(url: string): Promise<PageFile | undefined> {
  const page = await fetchPublicFile(url, {
    accept: "text/html",
    maxBytes: MAX_PAGE_BYTES,
    mayVisit: isPublicPage,
    isEnough: (chunk, size) => size > MAX_PAGE_BYTES || chunk.includes("</head>"),
  });
  if (page === undefined) return undefined;
  const isPage = page !== "nothing" && page.contentType.startsWith("text/html");
  const head = (isPage && readPageHead(page)) || NOTHING_TOLD;
  return { mimeType: "application/json", bytes: Buffer.from(JSON.stringify(head)) };
}

async function downloadPicture(url: string): Promise<PageFile | undefined> {
  const picture = await fetchPublicFile(url, {
    accept: "image/webp,image/jpeg,image/png",
    maxBytes: MAX_PICTURE_BYTES,
    mayVisit: (address) => isOpenSite(new URL(address)),
  });
  if (picture === undefined || picture === "nothing") return undefined;
  const mimeType = sniffRasterImage(picture.bytes);
  return mimeType ? { mimeType, bytes: picture.bytes } : undefined;
}

/** Reads what a public page says about itself. Every other address is never visited. */
export async function previewPage(source: PageSource, url: string): Promise<PageHead | undefined> {
  if (!isPublicPage(url)) return undefined;
  const file = await findFile(source, `page ${url}`, () => downloadHead(url));
  if (file === undefined) return undefined;
  const head = JSON.parse(Buffer.from(file.bytes).toString("utf8")) as PageHead;
  return head.title === "" ? undefined : head;
}

/** Serves the picture of a page that a message links to. */
export async function servePagePictureHttpRequest(
  source: PageSource,
  parsedUrl: URL,
  res: NodeHttp.ServerResponse,
): Promise<void> {
  const page = await previewPage(source, parsedUrl.searchParams.get("url") ?? "");
  const pictureUrl = page?.pictureUrl;
  const picture =
    pictureUrl === undefined
      ? undefined
      : await findFile(source, `picture ${pictureUrl}`, () => downloadPicture(pictureUrl));
  writeIconResponse(
    res,
    picture === undefined ? "unanswered" : { contentType: picture.mimeType, bytes: picture.bytes },
  );
}
