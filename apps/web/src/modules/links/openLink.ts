import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import { findCallApp, isVideoCallUrl } from "@airdust/shared/calendar/calendarLinks";
import { readTeamsPlace, type TeamsPlace } from "@airdust/shared/chat/teamsLinks";

import { openExternalLink, openInCallApp } from "../../window/desktopHost.ts";
import { openCallLobby } from "../calls/lobby/callLobby.ts";
import { openPlace } from "../places/placeOpener.ts";

interface LinkedChat {
  readonly channelId: string;
  readonly targetId: string | null;
  readonly threadParentId: string | null;
}

/** Shows a Teams chat or message here, or in the app of Teams when Airdust does not have it. */
async function openTeamsPlace(url: string, place: TeamsPlace): Promise<void> {
  const chat = await callDaemonRpc<LinkedChat | null>("chat.findLinked", { ...place }).catch(
    () => null,
  );
  if (chat === null) {
    openInCallApp(url);
    return;
  }
  openPlace({
    source: "teams",
    channelId: chat.channelId,
    targetId: chat.targetId ?? undefined,
    threadParentId: chat.threadParentId ?? undefined,
  });
}

/**
 * Opens a link from a message, a mail or a note: a meeting, chat or message of Teams in Airdust,
 * the rest outside it.
 */
export function openLink(url: string): void {
  if (findCallApp(url) === "teams" && isVideoCallUrl(url)) {
    openCallLobby({ title: "Teams meeting", joinUrl: url });
    return;
  }
  const teamsPlace = readTeamsPlace(url);
  if (teamsPlace === undefined) openExternalLink(url);
  else void openTeamsPlace(url, teamsPlace);
}
