import { findCallApp, unwrapLink } from "./calendarLinks.ts";

const PLACE_RE = /\/l\/(channel|chat|message|team)\/([^/?#]+)(?:\/([^/?#]+))?/i;

/** A chat or a message in Teams by the ids Teams gave them, or the chat with one person. */
export type TeamsPlace =
  | { readonly chatId: string; readonly messageId?: string | undefined }
  | { readonly personEmail: string };

function decodePart(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

/**
 * Reads who a link starts a chat with. Nothing for a group, or when the link also holds a text to
 * send, which only Teams fills in.
 */
function readChatPartner({ pathname, searchParams }: URL): string | undefined {
  if (!/^\/l\/chat\/0\/0$/i.test(pathname) || searchParams.has("message")) return undefined;
  const people = (searchParams.get("users") ?? "").split(",").filter((email) => email !== "");
  return people.length === 1 ? people[0]?.trim() : undefined;
}

/** Reads which chat or message a Teams link leads to, or returns undefined for any other link. */
export function readTeamsPlace(link: string): TeamsPlace | undefined {
  if (findCallApp(link) !== "teams") return undefined;
  const url = new URL(unwrapLink(link));
  const personEmail = readChatPartner(url);
  if (personEmail !== undefined) return { personEmail };
  const [, kind, chatId, messageId] = PLACE_RE.exec(url.pathname + url.hash) ?? [];
  if (kind === undefined || chatId === undefined) return undefined;
  const namesMessage = kind.toLowerCase() === "message" && messageId !== undefined;
  return {
    chatId: decodePart(chatId),
    messageId: namesMessage ? decodePart(messageId) : undefined,
  };
}
