import { findCallApp, unwrapLink } from "../calendar/calendarLinks.ts";

const PLACE_RE = /\/l\/(channel|chat|message|team)\/([^/?#]+)(?:\/([^/?#]+))?/i;

/** One person to chat with, in one organisation when the link names it. */
export interface TeamsChatPartner {
  readonly personEmail: string;
  readonly tenantId?: string | undefined;
}

/** A chat or a message in Teams by the ids Teams gave them, or the chat with one person. */
export type TeamsPlace =
  | { readonly chatId: string; readonly messageId?: string | undefined }
  | TeamsChatPartner;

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
function readChatPartner({ pathname, searchParams }: URL): TeamsChatPartner | undefined {
  if (!/^\/l\/chat\/0\/0$/i.test(pathname) || searchParams.has("message")) return undefined;
  const users = (searchParams.get("users") ?? "").split(",").map((email) => email.trim());
  const [personEmail, ...others] = users.filter((email) => email !== "");
  if (personEmail === undefined || others.length > 0) return undefined;
  return { personEmail, tenantId: searchParams.get("tenantId") ?? undefined };
}

/** Reads which chat or message a Teams link leads to, or returns undefined for any other link. */
export function readTeamsPlace(link: string): TeamsPlace | undefined {
  if (findCallApp(link) !== "teams") return undefined;
  const url = new URL(unwrapLink(link));
  const partner = readChatPartner(url);
  if (partner !== undefined) return partner;
  const [, kind, chatId, messageId] = PLACE_RE.exec(url.pathname + url.hash) ?? [];
  if (kind === undefined || chatId === undefined) return undefined;
  const namesMessage = kind.toLowerCase() === "message" && messageId !== undefined;
  return {
    chatId: decodePart(chatId),
    messageId: namesMessage ? decodePart(messageId) : undefined,
  };
}
