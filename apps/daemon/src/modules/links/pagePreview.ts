// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import type * as NodeHttp from "node:http";

import { dropHash, isOpenSite, isPublicPage } from "@airdust/shared/links/pageLinks";

import type { Connectivity } from "../../sync/Connectivity.ts";
import { sniffRasterImage } from "../files/rasterImage.ts";
import {
  EVERYBODY,
  keepFile,
  type KeptFilesSource,
  openKeptFile,
  readKeptFile,
  readKeptFileClearCount,
} from "../files/store/keptFiles.ts";
import { writeIconResponse } from "../people/senderIconHttp.ts";
import { type PageHead, readPageHead } from "./pageHead.ts";
import { fetchPublicFile } from "./publicFetch.ts";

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
const MAX_REMEMBERED = 500;
const IS_HTML = /^text\/html\s*(?:;|$)/i;
const NOTHING_TOLD: PageHead = { title: "" };

/** What nobody answered for, and when to ask again. */
const unansweredUntil = new Map<string, number>();
/** What pages said since the start, also when no files are kept on this Mac. */
const readHeads = new Map<string, PageHead>();

function remember<Value>(known: Map<string, Value>, name: string, value: Value): void {
  if (known.size >= MAX_REMEMBERED) known.clear();
  known.set(name, value);
}

/** Has pages that nobody answered for asked again once there is a connection. */
export const forgetUnansweredPages = () => unansweredUntil.clear();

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
  if (file === undefined && source.connectivity.isOffline()) return undefined;
  if (file === undefined) remember(unansweredUntil, name, Date.now() + TRY_AGAIN_AFTER_MS);
  else await keepFile(place, { filename: "page", ...file }, clearCount);
  return file;
}

/** A page that tells nothing is kept as such, so that its site is not asked again. */
async function downloadHead(source: PageSource, url: string): Promise<PageFile | undefined> {
  const page = await fetchPublicFile(url, {
    accept: "text/html",
    maxBytes: MAX_PAGE_BYTES,
    mayVisit: (address) => !source.connectivity.isOffline() && isPublicPage(address),
    isEnough: (chunk, size) => size > MAX_PAGE_BYTES || chunk.includes("</head>"),
  });
  if (page === undefined) return undefined;
  const isPage = page !== "nothing" && IS_HTML.test(page.contentType);
  const head = (isPage && readPageHead(page)) || NOTHING_TOLD;
  return { mimeType: "application/json", bytes: Buffer.from(JSON.stringify(head)) };
}

async function downloadPicture(source: PageSource, url: string): Promise<PageFile | undefined> {
  const picture = await fetchPublicFile(url, {
    accept: "image/webp,image/jpeg,image/png",
    maxBytes: MAX_PICTURE_BYTES,
    mayVisit: (address) => !source.connectivity.isOffline() && isOpenSite(new URL(address)),
  });
  if (picture === undefined || picture === "nothing") return undefined;
  const mimeType = sniffRasterImage(picture.bytes);
  return mimeType ? { mimeType, bytes: picture.bytes } : undefined;
}

/** Reads what a public page says about itself. Every other address is never visited. */
export async function previewPage(
  source: PageSource,
  address: string,
): Promise<PageHead | undefined> {
  if (!isPublicPage(address)) return undefined;
  const url = dropHash(address);
  let head = readHeads.get(url);
  if (head === undefined) {
    const file = await findFile(source, `page ${url}`, () => downloadHead(source, url));
    if (file === undefined) return undefined;
    head = JSON.parse(Buffer.from(file.bytes).toString("utf8")) as PageHead;
    remember(readHeads, url, head);
  }
  return head.title === "" ? undefined : head;
}

async function findPicture(source: PageSource, url: string): Promise<PageFile | undefined> {
  const pictureUrl = (await previewPage(source, url))?.pictureUrl;
  if (pictureUrl === undefined) return undefined;
  return findFile(source, `picture ${pictureUrl}`, () => downloadPicture(source, pictureUrl));
}

/** Serves the picture of a page that a message links to. */
export async function servePagePictureHttpRequest(
  source: PageSource,
  parsedUrl: URL,
  res: NodeHttp.ServerResponse,
): Promise<void> {
  const url = parsedUrl.searchParams.get("url") ?? "";
  const picture = await findPicture(source, url).catch(() => undefined);
  writeIconResponse(
    res,
    picture === undefined ? "unanswered" : { contentType: picture.mimeType, bytes: picture.bytes },
  );
}
