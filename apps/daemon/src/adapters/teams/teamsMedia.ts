import { type DefaultTreeAdapterMap, parseFragment } from "parse5";

import type { OwnEmoji } from "../../store/ownEmoji.ts";
import { parseJsonSafe } from "../../store/queryRows.ts";
import type { ParsedChatFile, ParsedChatLink } from "../chatMessage.ts";
import { asRecord, asString } from "../jsonValue.ts";
import { COMPANY_EMOJI_TYPE, isTeamsEmoji, readCompanyEmojiKey } from "./teamsElements.ts";

type Element = DefaultTreeAdapterMap["element"];
type ParentNode = DefaultTreeAdapterMap["parentNode"];

const AUDIO_CARD_TYPE = "application/vnd.microsoft.card.audio";
const VIDEO_VIEW = /\/views\/video$/;
const EMOJI_TYPE = "http://schema.skype.com/Emoji";
const VOICE = { name: "Voice message.m4a", mimeType: "audio/mp4" };
/** Files Teams puts in the text itself, by their tag. */
const MEDIA_BY_TAG = new Map([
  ["img", { name: "Image", mimeType: "image/*" }],
  ["video", { name: "Video.mp4", mimeType: "video/mp4" }],
  ["audio", VOICE],
]);
const MIME_BY_EXTENSION = new Map([
  ["csv", "text/csv"],
  ["doc", "application/msword"],
  ["docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  ["gif", "image/gif"],
  ["jpeg", "image/jpeg"],
  ["jpg", "image/jpeg"],
  ["json", "application/json"],
  ["md", "text/markdown"],
  ["pdf", "application/pdf"],
  ["png", "image/png"],
  ["ppt", "application/vnd.ms-powerpoint"],
  ["pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
  ["txt", "text/plain"],
  ["webp", "image/webp"],
  ["xls", "application/vnd.ms-excel"],
  ["xlsm", "application/vnd.ms-excel.sheet.macroenabled.12"],
  ["xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  ["zip", "application/zip"],
]);

/** Teams keeps pictures, videos and voice messages on these, behind its own sign-in. */
export function isKeptByTeams(url: string): boolean {
  const { protocol, host = "" } = URL.parse(url) ?? {};
  if (protocol !== "https:") return false;
  return host.endsWith(".asm.skype.com") || host.endsWith(".asyncgw.teams.microsoft.com");
}

/** The moving pictures people pick in Teams come straight from these two. They want no sign-in. */
export function isPublicPicture(url: string): boolean {
  const { protocol, host = "" } = URL.parse(url) ?? {};
  return protocol === "https:" && (host.endsWith(".giphy.com") || host.endsWith(".tenor.com"));
}

function readAttributes(element: Element): ReadonlyMap<string, string> {
  return new Map(element.attrs.map(({ name, value }) => [name, value]));
}

interface MediaElement {
  readonly element: Element;
  readonly kind: Pick<ParsedChatFile, "name" | "mimeType">;
}

function listMedia(node: ParentNode): ReadonlyArray<MediaElement> {
  return node.childNodes.flatMap((child) => {
    if (!("tagName" in child)) return [];
    const kind = MEDIA_BY_TAG.get(child.tagName);
    return kind === undefined ? listMedia(child) : [{ element: child, kind }];
  });
}

/** Reads a length such as `PT1M42.5S`. */
function readDurationMs(value = ""): number | undefined {
  const match = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?$/.exec(value);
  if (match === null) return undefined;
  const [hours, minutes, seconds] = match.slice(1).map((part) => Number(part ?? 0));
  const total = ((hours ?? 0) * 60 + (minutes ?? 0)) * 60 + (seconds ?? 0);
  return total > 0 ? Math.round(total * 1000) : undefined;
}

function keepReadable(url: string | undefined): string | undefined {
  return url !== undefined && (isKeptByTeams(url) || isPublicPicture(url)) ? url : undefined;
}

/** Finds the small picture of something in the text. Teams keeps one next to each video. */
function findPreviewUrl(tagName: string, url: string | undefined, poster: string | undefined) {
  if (tagName === "img") return url;
  const known = keepReadable(poster);
  if (known !== undefined || url === undefined || !isKeptByTeams(url)) return known;
  return VIDEO_VIEW.test(url) ? url.replace(VIDEO_VIEW, "/views/thumbnail") : undefined;
}

function readMedia({ element, kind }: MediaElement, index: number): ParsedChatFile {
  const attributes = readAttributes(element);
  const source = attributes.get("src");
  const url = keepReadable(source);
  const isElsewhere = url === undefined && source?.startsWith("https://") === true;
  const alt = element.tagName === "img" ? attributes.get("alt")?.trim() : undefined;
  const name = alt !== undefined && alt.length > 0 ? alt : kind.name;
  return {
    externalId: `image-${String(index)}`,
    ...kind,
    name,
    sizeBytes: 0,
    place: {
      url,
      previewUrl: findPreviewUrl(element.tagName, url, attributes.get("poster")),
      webUrl: isElsewhere ? source : undefined,
      width: Number(attributes.get("width")) || undefined,
      height: Number(attributes.get("height")) || undefined,
      durationMs: readDurationMs(attributes.get("data-duration") ?? attributes.get("duration")),
    },
  };
}

/** Reads the pictures, videos and voice messages inside a Teams message, leaving out emoji. */
export function readTeamsMedia(html: string): ReadonlyArray<ParsedChatFile> {
  if (!/<(?:img|video|audio)\b/i.test(html)) return [];
  return listMedia(parseFragment(html))
    .filter(({ element }) => {
      const isDrawing = readAttributes(element).get("itemtype") === EMOJI_TYPE;
      return !isDrawing && !isTeamsEmoji(element);
    })
    .map(readMedia);
}

/** Lists the emoji a company made that stand in a Teams message. */
export function readCompanyEmoji(html: string): ReadonlyArray<OwnEmoji> {
  if (!html.includes(COMPANY_EMOJI_TYPE)) return [];
  return listMedia(parseFragment(html)).flatMap(({ element }) => {
    const attributes = readAttributes(element);
    const key = attributes.get("itemid") ?? "";
    const emoji = readCompanyEmojiKey(key);
    const isCompanyMade = attributes.get("itemtype") === COMPANY_EMOJI_TYPE;
    return isCompanyMade && emoji !== undefined ? [{ name: emoji.name, pictureUrl: key }] : [];
  });
}

function asRecords(value: unknown): ReadonlyArray<Record<string, unknown>> {
  const list = typeof value === "string" ? parseJsonSafe<unknown>(value, []) : value;
  return Array.isArray(list) ? list.map(asRecord) : [];
}

function readVoiceCards(properties: Record<string, unknown>): ReadonlyArray<ParsedChatFile> {
  return asRecords(properties["cards"]).flatMap((card, index) => {
    const content = asRecord(card["content"]);
    const url = asString(asRecords(content["media"])[0]?.["url"]);
    if (asString(card["contentType"]) !== AUDIO_CARD_TYPE || !isKeptByTeams(url)) return [];
    const durationMs = readDurationMs(asString(content["duration"]));
    return [
      { externalId: `card-${String(index)}`, ...VOICE, sizeBytes: 0, place: { url, durationMs } },
    ];
  });
}

/**
 * Adds the voice messages Teams sends as a card beside the text. One that is in the text as well is
 * kept once, with the length the card gives.
 */
export function addTeamsVoiceCards(
  media: ReadonlyArray<ParsedChatFile>,
  properties: Record<string, unknown>,
): ReadonlyArray<ParsedChatFile> {
  const cards = readVoiceCards(properties);
  const inText = media.map((file) => {
    const card = cards.find(({ place }) => place.url === file.place.url);
    const durationMs = file.place.durationMs ?? card?.place.durationMs;
    return { ...file, place: { ...file.place, durationMs } };
  });
  const besideText = cards.filter(
    ({ place }) => !media.some((file) => file.place.url === place.url),
  );
  return [...inText, ...besideText];
}

/** Says what kind of file this is, going by its name. */
export function guessMimeType(name: string): string {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return "application/octet-stream";
  const extension = name.slice(dot + 1).toLowerCase();
  return MIME_BY_EXTENSION.get(extension) ?? "application/octet-stream";
}

function readFileSize(file: Record<string, unknown>, info: Record<string, unknown>): number {
  for (const candidate of [file["size"], file["fileSize"], info["size"]]) {
    const size = Number(candidate);
    if (Number.isFinite(size) && size > 0) return size;
  }
  return 0;
}

/** Reads the files shared with a Teams message. They are in SharePoint, so they open there. */
export function readTeamsFiles(properties: Record<string, unknown>): ReadonlyArray<ParsedChatFile> {
  return asRecords(properties["files"]).map((file, index) => {
    const name = asString(file["fileName"]) || asString(file["title"]) || "File";
    const info = asRecord(file["fileInfo"]);
    const preview = asRecord(file["filePreview"]);
    const previewUrl = asString(preview["previewUrl"]);
    const webUrl =
      asString(info["shareUrl"]) || asString(file["objectUrl"]) || asString(info["fileUrl"]);
    return {
      externalId: asString(file["id"]) || String(index),
      name,
      mimeType: guessMimeType(name),
      sizeBytes: readFileSize(file, info),
      place: {
        previewUrl: isKeptByTeams(previewUrl) ? previewUrl : undefined,
        webUrl: webUrl.startsWith("https://") ? webUrl : undefined,
        width: Number(preview["previewWidth"]) || undefined,
        height: Number(preview["previewHeight"]) || undefined,
      },
    };
  });
}

/** Reads what Teams says about the links in a message. */
export function readTeamsLinks(properties: Record<string, unknown>): ReadonlyArray<ParsedChatLink> {
  return asRecords(properties["links"])
    .map((link) => {
      const preview = asRecord(link["preview"]);
      const pictureUrl = asString(preview["previewurl"]);
      return {
        url: asString(link["url"]),
        title: asString(preview["title"]),
        pictureUrl: isKeptByTeams(pictureUrl) ? pictureUrl : undefined,
      };
    })
    .filter(({ url, title }) => /^https?:/.test(url) && title.length > 0);
}
