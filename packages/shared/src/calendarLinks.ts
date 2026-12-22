import type { CalendarEventView } from "@airdust/contracts";

const VIDEO_CALL_RE =
  /https?:\/\/(?:meet\.google\.com\/[^\s<>)"']+|(?:[a-z0-9-]+\.)?zoom(?:gov)?\.(?:us|com)\/(?:j|my|w)\/[^\s<>)"']+|teams\.(?:microsoft|live|cloud\.microsoft)(?:\.com)?\/(?:l\/meetup-join|meet)\/[^\s<>)"']+|(?!www\.)[a-z0-9-]+\.webex\.com\/[^\s<>)"']+|facetime\.apple\.com\/join[^\s<>)"']+|(?:app\.)?whereby\.com\/[^\s<>)"']+)/i;

/** Whether a web address joins a video call. */
export function isVideoCallUrl(url: string | undefined): url is string {
  return VIDEO_CALL_RE.exec(url ?? "")?.index === 0;
}

/** The link that joins the video call of an event, from its link, location or notes. */
export function findVideoCallUrl(
  ev: Pick<CalendarEventView, "joinUrl" | "locationName" | "description">,
): string | undefined {
  if (isVideoCallUrl(ev.joinUrl)) return ev.joinUrl.replace(/&amp;/g, "&");
  for (const text of [ev.joinUrl, ev.locationName, ev.description]) {
    const match = VIDEO_CALL_RE.exec(text ?? "");
    if (match !== null) return match[0].replace(/&amp;/g, "&").replace(/[.,;:!?]+$/, "");
  }
  return undefined;
}

/** Whether a text is a web or mail address that can be opened. */
export function isLink(text: string | undefined): text is string {
  return /^(?:https?:\/\/|mailto:)/i.test(text ?? "");
}
