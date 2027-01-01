const LINK_RE = /https?:\/\/[^\s<>"]+/gi;
const CALL_KEY_RE = /19:meeting_[^@/?]+@thread\.v2|\/meet\/\d{6,}/i;

/** The part of a join link that names the call, whichever way the link was written. */
export function readCallKey(joinUrl: string | undefined): string | undefined {
  if (joinUrl === undefined) return undefined;
  let link = joinUrl;
  try {
    link = decodeURIComponent(joinUrl);
  } catch {
    link = joinUrl;
  }
  return CALL_KEY_RE.exec(link)?.[0].toLowerCase();
}

/** Every call that the links in a text name. */
export function listCallKeys(text: string): Array<string> {
  return (text.match(LINK_RE) ?? []).flatMap((link) => readCallKey(link) ?? []);
}

/** Whether two keys are of two calls. Links of a different form can still be of the same one. */
export function isOtherCallKey(key: string | undefined, otherKey: string | undefined): boolean {
  if (key === undefined || otherKey === undefined || key === otherKey) return false;
  return key.startsWith("/meet/") === otherKey.startsWith("/meet/");
}

export const isOtherCall = (joinUrl: string | undefined, otherUrl: string | undefined) =>
  isOtherCallKey(readCallKey(joinUrl), readCallKey(otherUrl));
