// @effect-diagnostics nodeBuiltinImport:off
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

/** Finds a file kept on this Mac, or else downloads it and keeps it. */
async function findFile(
  source: PageSource,
  name: string,
  download: () => Promise<PageFile | undefined>,
): Promise<PageFile | undefined> {
  const place = { source, owner: EVERYBODY, name };
  const kept = await openKeptFile(place);
  if (kept !== undefined) return { mimeType: kept.mimeType, bytes: await readKeptFile(kept) };
  if (source.connectivity.isOffline()) return undefined;
  const clearCount = readKeptFileClearCount(place);
  const file = await download();
  if (file !== undefined) await keepFile(place, { filename: "page", ...file }, clearCount);
  return file;
}

async function downloadHead(url: string): Promise<PageFile | undefined> {
  const page = await fetchPublicFile(url, {
    accept: "text/html",
    maxBytes: MAX_PAGE_BYTES,
    mayVisit: isPublicPage,
    isEnough: (chunk, size) => size > MAX_PAGE_BYTES || chunk.includes("</head>"),
  });
  if (page === undefined || !page.contentType.startsWith("text/html")) return undefined;
  const head = readPageHead(page);
  return head && { mimeType: "application/json", bytes: Buffer.from(JSON.stringify(head)) };
}

async function downloadPicture(url: string): Promise<PageFile | undefined> {
  const picture = await fetchPublicFile(url, {
    accept: "image/webp,image/jpeg,image/png",
    maxBytes: MAX_PICTURE_BYTES,
    mayVisit: (address) => isOpenSite(new URL(address)),
  });
  const mimeType = picture && sniffRasterImage(picture.bytes);
  return picture && mimeType ? { mimeType, bytes: picture.bytes } : undefined;
}

/** Reads what a public page says about itself. Every other address is never visited. */
export async function previewPage(source: PageSource, url: string): Promise<PageHead | undefined> {
  if (!isPublicPage(url)) return undefined;
  const file = await findFile(source, `page ${url}`, () => downloadHead(url));
  return file && (JSON.parse(Buffer.from(file.bytes).toString("utf8")) as PageHead);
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
