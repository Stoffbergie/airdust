import { useState } from "react";

import { OverlayShell } from "../../ui/popups/overlay-shell.tsx";
import { SettingsCloseContext } from "../../ui/settings-page-frame.tsx";
import type { useAirdustWorkspace } from "../../workspace/useAirdustWorkspace.ts";
import type { SettingsPage } from "../../workspace/workspaceTypes.ts";
import { SettingsAgentsPage } from "./SettingsAgentsPage.tsx";
import { SettingsGeneralPage } from "./SettingsGeneralPage.tsx";
import { SettingsLookPage } from "./SettingsLookPage.tsx";
import { SettingsNav } from "./SettingsNav.tsx";
import { SettingsNotificationsPage } from "./SettingsNotificationsPage.tsx";
import { SettingsOfflinePage } from "./SettingsOfflinePage.tsx";
import { SettingsRepliesPage } from "./SettingsRepliesPage.tsx";
import { SettingsSourcePage } from "./SettingsSourcePage.tsx";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

function OpenPage(props: {
  readonly ws: Workspace;
  readonly page: SettingsPage;
  readonly isWatchingTrim: boolean;
  readonly onWatchTrimChange: (watching: boolean) => void;
}) {
  const { ws, page } = props;
  switch (page) {
    case "general":
      return <SettingsGeneralPage ws={ws} />;
    case "look":
      return <SettingsLookPage ws={ws} />;
    case "notifications":
      return <SettingsNotificationsPage accounts={ws.accounts} opensAtLogin={ws.launchAtLogin} />;
    case "replies":
      return <SettingsRepliesPage ws={ws} />;
    case "agents":
      return <SettingsAgentsPage ws={ws} />;
    case "offline":
      return (
        <SettingsOfflinePage
          isStayingOffline={ws.snapshot?.network?.isStayingOffline ?? false}
          revision={ws.revision}
          isWatchingTrim={props.isWatchingTrim}
          onWatchTrimChange={props.onWatchTrimChange}
          onStayOffline={ws.setStayOffline}
        />
      );
    case "mail":
    case "calendar":
    case "notes":
    case "reminders":
    case "teams":
    case "slack":
    case "whatsapp":
      return <SettingsSourcePage key={page} ws={ws} source={page} />;
  }
}

/**
 * Settings: the pages and the apps at the left, and rows with a switch or choice that works at
 * once.
 */
export function SettingsModal({
  ws,
  onClose,
}: {
  readonly ws: Workspace;
  readonly onClose: () => void;
}) {
  const [page, setPage] = useState<SettingsPage>(ws.settingsPage);
  const [isWatchingTrim, setIsWatchingTrim] = useState(false);
  const openPage = (next: SettingsPage) => {
    if (next === "agents") ws.setSelectedAgentId("");
    setPage(next);
  };
  return (
    <OverlayShell
      title="Settings"
      widthClass="w-[920px]"
      heightClass="h-[min(664px,calc(100vh-32px))]"
      onClose={onClose}
    >
      <div className="airdust-settings grid min-h-0 flex-1 grid-cols-[min(var(--chosen-settings,224px),40%)_minmax(0,1fr)] grid-rows-[minmax(0,1fr)]">
        <SettingsNav ws={ws} page={page} onOpen={openPage} />
        <SettingsCloseContext value={onClose}>
          <OpenPage
            ws={ws}
            page={page}
            isWatchingTrim={isWatchingTrim}
            onWatchTrimChange={setIsWatchingTrim}
          />
        </SettingsCloseContext>
      </div>
    </OverlayShell>
  );
}
