import * as Electron from "electron";

import { unwrapLink } from "@airdust/shared/calendar/calendarLinks";

import { openInBrowser } from "../links/browserLink.ts";
import { findWebCall } from "./callSite.ts";

/** Turns the web link of a call into the address that its app takes. */
function findAppAddress(link: string): string | undefined {
  const call = findWebCall(link);
  if (call === undefined) return undefined;
  const { pathname, search, hash, searchParams } = new URL(unwrapLink(link));
  if (call.app === "teams") {
    const target = searchParams.get("url") ?? `${pathname}${search}${hash}`;
    return `msteams:${/\/(?:l|meet)\/.*/.exec(target)?.[0] ?? target}`;
  }
  const [, , teamId = "", channelId = ""] = pathname.split("/");
  return `slack://channel?team=${teamId}&id=${channelId}`;
}

/**
 * Opens a call, chat or message in the app of Teams or Slack, or in the browser when this Mac does
 * not have it.
 */
export function openInCallApp(link: string): void {
  const address = findAppAddress(link);
  const isInstalled =
    address !== undefined && Electron.app.getApplicationNameForProtocol(address) !== "";
  if (!isInstalled) {
    openInBrowser(link);
    return;
  }
  Electron.shell.openExternal(address).catch(() => openInBrowser(link));
}
