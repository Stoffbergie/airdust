import { findCallApp, unwrapLink } from "./calendarLinks.ts";

const PLACE_RE = /\/l\/(channel|chat|message|team)\/([^/?#]+)(?:\/([^/?#]+))?/i;

/** A chat or a message in Teams, by the ids Teams gave them. */
export interface TeamsPlace {
  readonly chatId: string;
  readonly messageId?: string | undefined;
}

function decodePart(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

/** Reads which chat or message a Teams link leads to, or returns undefined for any other link. */
export function readTeamsPlace(link: string): TeamsPlace | undefined {
  if (findCallApp(link) !== "teams") return undefined;
  const { pathname, hash } = new URL(unwrapLink(link));
  const [, kind, chatId, messageId] = PLACE_RE.exec(pathname + hash) ?? [];
  if (kind === undefined || chatId === undefined) return undefined;
  const namesMessage = kind.toLowerCase() === "message" && messageId !== undefined;
  return {
    chatId: decodePart(chatId),
    messageId: namesMessage ? decodePart(messageId) : undefined,
  };
}
