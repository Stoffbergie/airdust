import { findCallApp, isVideoCallUrl } from "@airdust/shared/calendarLinks";

import { openCallLobby } from "./callLobby.ts";
import { openExternalLink } from "./desktopHost.ts";

/** Opens a link from a message, a mail or a note: a Teams meeting in Airdust, the rest outside it. */
export function openLink(url: string): void {
  if (findCallApp(url) === "teams" && isVideoCallUrl(url)) {
    openCallLobby({ title: "Teams meeting", joinUrl: url });
    return;
  }
  openExternalLink(url);
}
