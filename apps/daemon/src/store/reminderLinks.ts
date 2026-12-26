const MAIL_LINK_RE = /\bmessage:(?:\/\/)?(%3c[^\s<>"]+?%3e|<[^\s<>"]+>)/i;
const SLACK_LINK_RE = /https:\/\/[\w.-]+\.slack\.com\/archives\/([A-Z0-9]+)\/p(\d+)(\d{6})\b/;
const TEAMS_LINK_RE = /https:\/\/teams\.microsoft\.com\/l\/message\/([^/\s]+)\/(\d+)(?![\w/])/;

/** The message a link points at, by the names its own app gave it. */
export type LinkedMessage =
  | { readonly source: "mail"; readonly messageId: string }
  | {
      readonly source: "slack" | "teams";
      readonly channelId: string;
      readonly messageId: string;
    };

interface FoundLink {
  readonly position: number;
  readonly message: LinkedMessage;
}

function decodePart(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

function findMailLink(text: string): FoundLink | undefined {
  const match = MAIL_LINK_RE.exec(text);
  if (match?.[1] === undefined) return undefined;
  return { position: match.index, message: { source: "mail", messageId: decodePart(match[1]) } };
}

function findSlackLink(text: string): FoundLink | undefined {
  const match = SLACK_LINK_RE.exec(text);
  if (match?.[1] === undefined) return undefined;
  const messageId = `${match[2] ?? ""}.${match[3] ?? ""}`;
  return { position: match.index, message: { source: "slack", channelId: match[1], messageId } };
}

function findTeamsLink(text: string): FoundLink | undefined {
  const match = TEAMS_LINK_RE.exec(text);
  if (match?.[1] === undefined || match[2] === undefined) return undefined;
  const channelId = decodePart(match[1]);
  return { position: match.index, message: { source: "teams", channelId, messageId: match[2] } };
}

/** Finds the first link to a mail or chat message in a text. */
export function findMessageLink(text: string): LinkedMessage | undefined {
  const links = [findMailLink(text), findSlackLink(text), findTeamsLink(text)];
  return links
    .filter((link) => link !== undefined)
    .toSorted((a, b) => a.position - b.position)
    .at(0)?.message;
}
