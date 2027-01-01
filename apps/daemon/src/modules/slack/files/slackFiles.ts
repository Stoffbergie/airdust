// @effect-diagnostics globalFetch:off nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import * as NodePath from "node:path";

import { asRecord, asRecords, asString } from "../../../formats/jsonValue.ts";
import { VOICE_MESSAGE } from "../../chat/messages/chatFileNames.ts";
import type {
  ChatFilePlace,
  ParsedChatFile,
  ParsedChatLink,
} from "../../chat/messages/chatMessage.ts";
import type { ChatFileRequest } from "../../chat/sync/chatDriver.ts";
import { parseRetryAfterMs } from "../../chat/sync/httpRetryAfter.ts";
import { SlackApiError } from "../slackApiError.ts";
import { type SlackApiDeps, type SlackWorkspaceSession } from "../slackHttp.ts";

const FILE_HOST = "files.slack.com";
/** Fetches pictures from other sites, so those do not see who looks. Wants no sign-in. */
const PICTURE_PROXY = "https://slack-imgs.com/";

function readNumber(value: unknown): number | undefined {
  const number = Number(value ?? 0);
  return number > 0 ? number : undefined;
}

function isKeptBySlack(url: string): boolean {
  const { protocol, host } = URL.parse(url) ?? {};
  return protocol === "https:" && host === FILE_HOST;
}

function readPlace(file: Record<string, unknown>): ChatFilePlace {
  const url = asString(file["url_private_download"]) || asString(file["url_private"]);
  const isHere = isKeptBySlack(url);
  const webUrl = isHere ? "" : asString(file["permalink"]) || url;
  const thumbnails = [file["thumb_video"], file["thumb_720"], file["thumb_480"]].map(asString);
  const isImage = asString(file["mimetype"]).startsWith("image/");
  const pictures = isImage && isHere ? [...thumbnails, url] : thumbnails;
  const samples = file["audio_wave_samples"];
  return {
    url: isHere ? url : undefined,
    previewUrl: pictures.find(isKeptBySlack),
    webUrl: webUrl.startsWith("https://") ? webUrl : undefined,
    width: readNumber(file["original_w"]) ?? readNumber(file["thumb_video_w"]),
    height: readNumber(file["original_h"]) ?? readNumber(file["thumb_video_h"]),
    durationMs: readNumber(file["duration_ms"]),
    waveform: Array.isArray(samples) ? samples.map(Number) : undefined,
  };
}

/** Slack names a recording after what it is made with, so it gets the name others have. */
function readName(file: Record<string, unknown>): string {
  const name = asString(file["name"]) || asString(file["title"]) || "File";
  if (file["subtype"] !== "slack_audio") return name;
  return `${VOICE_MESSAGE}${NodePath.extname(name) || ".m4a"}`;
}

function readFile(file: Record<string, unknown>): ParsedChatFile {
  return {
    externalId: asString(file["id"]),
    name: readName(file),
    mimeType: asString(file["mimetype"]) || "application/octet-stream",
    sizeBytes: Number(file["size"] ?? 0) || 0,
    place: readPlace(file),
  };
}

/** Reads the files shared in a Slack message, leaving out deleted ones. */
export function readSlackFiles(msg: Record<string, unknown>): ReadonlyArray<ParsedChatFile> {
  return asRecords(msg["files"])
    .filter((file) => asString(file["id"]).length > 0 && asString(file["mode"]) !== "tombstone")
    .map(readFile);
}

function toPictureUrl(pictureUrl: string): string | undefined {
  if (isKeptBySlack(pictureUrl)) return pictureUrl;
  if (!pictureUrl.startsWith("https://")) return undefined;
  return `${PICTURE_PROXY}?c=1&o1=ro&url=${encodeURIComponent(pictureUrl)}`;
}

/** Finds where to read the picture an app put in a message, or nothing for one that cannot be. */
export function readSlackPictureUrl(picture: Record<string, unknown>): string | undefined {
  const { image_url: url, thumb_url: smallUrl, slack_file: file } = picture;
  return [url, smallUrl, asRecord(file)["url"]]
    .map((candidate) => toPictureUrl(asString(candidate)))
    .find((candidate) => candidate !== undefined);
}

/** Whether a link is shown as a card, and not in the text an app put under a message. */
export function hasSlackLinkCard(attachment: Record<string, unknown>): boolean {
  const isPreview = asString(attachment["from_url"]).length > 0;
  const hasPicture = readSlackPictureUrl(attachment) !== undefined;
  const url = asString(attachment["from_url"]) || asString(attachment["title_link"]);
  const hasTitle = asString(attachment["title"]).length > 0;
  return (isPreview || hasPicture) && hasTitle && /^https?:/.test(url);
}

/** Reads what Slack says about the links in a message. */
export function readSlackLinks(msg: Record<string, unknown>): ReadonlyArray<ParsedChatLink> {
  return asRecords(msg["attachments"])
    .filter(hasSlackLinkCard)
    .map((attachment) => ({
      url: asString(attachment["from_url"]) || asString(attachment["title_link"]),
      title: asString(attachment["title"]),
      pictureUrl: readSlackPictureUrl(attachment),
    }));
}

/** Lists the blocks of a message someone passed on. */
export function listSlackSharedBlocks(
  attachment: Record<string, unknown>,
): ReadonlyArray<Record<string, unknown>> {
  return asRecords(attachment["message_blocks"]).flatMap(({ message }) =>
    asRecords(asRecord(message)["blocks"]),
  );
}

/** Lists the pictures of blocks. One beside the small words of a context block is only an icon. */
function listBlockPictures(blocks: unknown): ReadonlyArray<Record<string, unknown>> {
  return asRecords(blocks)
    .flatMap((block) => {
      if (block["type"] === "section") return [asRecord(block["accessory"])];
      const elements = block["type"] === "context" ? asRecords(block["elements"]) : [block];
      return elements.every(({ type }) => type === "image") ? elements : [];
    })
    .filter(({ type }) => type === "image");
}

/** Tells pictures apart, so one that takes the place of another is read again. */
function hashText(text: string): string {
  return NodeCrypto.createHash("sha256").update(text).digest("hex").slice(0, 12);
}

function toPictureFile(picture: Record<string, unknown>, index: number): ParsedChatFile {
  const url = readSlackPictureUrl(picture);
  const title = asRecord(picture["title"])["text"] ?? picture["title"];
  return {
    externalId: `card-img-${String(index)}-${hashText(url ?? "")}`,
    name: asString(picture["alt_text"]) || asString(title) || "Image",
    mimeType: "image/*",
    sizeBytes: 0,
    place: {
      url,
      previewUrl: url,
      width: readNumber(picture["image_width"]) ?? readNumber(picture["thumb_width"]),
      height: readNumber(picture["image_height"]) ?? readNumber(picture["thumb_height"]),
    },
  };
}

/** Reads the files of messages someone passed on, and the pictures apps put in a message. */
export function readSlackCardFiles(msg: Record<string, unknown>): ReadonlyArray<ParsedChatFile> {
  const attachments = asRecords(msg["attachments"]);
  const pictures = [
    ...listBlockPictures(msg["blocks"]),
    ...attachments.flatMap((attachment) => [
      ...(hasSlackLinkCard(attachment) ? [] : [attachment]),
      ...listBlockPictures(attachment["blocks"]),
      ...listBlockPictures(listSlackSharedBlocks(attachment)),
    ]),
  ].filter((picture) => readSlackPictureUrl(picture) !== undefined);
  return [...attachments.flatMap(readSlackFiles), ...pictures.map(toPictureFile)];
}

/** Only Slack itself speaks for the account. A limit of the picture proxy says nothing about it. */
function toFileError(response: Response, isFile: boolean): SlackApiError {
  const isLimited = isFile && response.status === 429;
  const code = isLimited ? "ratelimited" : `http_${String(response.ok ? 403 : response.status)}`;
  return new SlackApiError({ method: "file", code, retryAfterMs: parseRetryAfterMs(response) });
}

/**
 * Sends one request, and follows Slack once to where it keeps the file. That address carries its
 * own permission, so the sign-in stays behind.
 */
async function fetchWithOneRedirect(
  url: string,
  request: {
    readonly signIn: Readonly<Record<string, string>>;
    readonly headers: Readonly<Record<string, string>>;
    readonly signal: AbortSignal;
  },
  deps?: SlackApiDeps,
): Promise<{ readonly response: Response; readonly isMoved: boolean }> {
  const { signIn, headers, signal } = request;
  const fetchImpl = deps?.fetchImpl ?? fetch;
  const response = await fetchImpl(url, {
    headers: { ...headers, ...signIn },
    redirect: "manual",
    signal,
  });
  const location = response.headers.get("location");
  if (response.status < 300 || response.status >= 400 || location === null) {
    return { response, isMoved: false };
  }
  await response.body?.cancel();
  const target = URL.parse(location, url);
  if (target?.protocol !== "https:") throw new Error("Refused a file outside Slack.");
  const moved = await fetchImpl(target.href, { headers, redirect: "error", signal });
  return { response: moved, isMoved: true };
}

/** Asks Slack for a file. Its sign-in page instead of the file means the sign-in did not work. */
export async function fetchSlackFile(
  session: SlackWorkspaceSession,
  url: string,
  { range, isWebPage, signal }: ChatFileRequest,
  deps?: SlackApiDeps,
): Promise<Response> {
  const isFile = isKeptBySlack(url);
  if (!isFile && !url.startsWith(`${PICTURE_PROXY}?`)) {
    throw new Error("Refused a file outside Slack.");
  }
  const signIn = { Authorization: `Bearer ${session.xoxcToken}`, Cookie: `d=${session.dCookie}` };
  const headers = {
    "Accept-Encoding": "identity",
    ...(range === undefined ? {} : { Range: range }),
  };
  const request = { signIn: isFile ? signIn : {}, headers, signal };
  const { response, isMoved } = await fetchWithOneRedirect(url, request, deps);
  const isPage = response.headers.get("content-type")?.startsWith("text/html") === true;
  const isSignInPage = isFile && isPage && isWebPage !== true;
  const isPastEnd = range !== undefined && response.status === 416;
  if (isPastEnd || (response.ok && !isSignInPage)) return response;
  await response.body?.cancel();
  throw toFileError(response, isFile && !isMoved);
}
