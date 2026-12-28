import { Inbox, PanelTop, Shield } from "lucide-react";
import { type ReactNode, useState } from "react";

import type { useAirdustWorkspace } from "../lib/useAirdustWorkspace.ts";
import type { ConfiguredSourceId, SettingsPage } from "../lib/workspaceTypes.ts";
import { SettingsLookPage } from "./SettingsLookPage.tsx";
import { SettingsMacPage } from "./SettingsMacPage.tsx";
import { SettingsSafetyPage } from "./SettingsSafetyPage.tsx";
import { SettingsSourcePage } from "./SettingsSourcePage.tsx";
import { SettingsSourcesPage } from "./SettingsSourcesPage.tsx";
import { HoverGlide } from "./ui/hover-glide.tsx";
import { OverlayShell } from "./ui/overlay-shell.tsx";
import { PaneDivider } from "./ui/pane-divider.tsx";
import { SettingsCloseContext } from "./ui/settings-page-frame.tsx";

type Workspace = ReturnType<typeof useAirdustWorkspace>;
type SettingsTab = Exclude<SettingsPage, ConfiguredSourceId>;

function HalfCircleIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9.5" stroke="currentColor" strokeWidth="1.7" />
      <path d="M12 2.5a9.5 9.5 0 0 1 0 19z" fill="currentColor" />
    </svg>
  );
}

const ICON = { size: 17, strokeWidth: 1.7, "aria-hidden": true } as const;

const TABS: ReadonlyArray<{
  readonly id: SettingsTab;
  readonly name: string;
  readonly icon: ReactNode;
  readonly needsWorkspace: boolean;
}> = [
  { id: "look", name: "Look", icon: <HalfCircleIcon />, needsWorkspace: false },
  { id: "sources", name: "Sources", icon: <Inbox {...ICON} />, needsWorkspace: true },
  { id: "mac", name: "This Mac", icon: <PanelTop {...ICON} />, needsWorkspace: false },
  { id: "safety", name: "Safety", icon: <Shield {...ICON} />, needsWorkspace: true },
];

function isSourcePage(page: SettingsPage): page is ConfiguredSourceId {
  return !TABS.some((tab) => tab.id === page);
}

function SettingsNav(props: {
  readonly tab: SettingsTab;
  readonly hasWorkspace: boolean;
  readonly onOpen: (tab: SettingsTab) => void;
}) {
  return (
    <nav
      aria-label="Settings"
      className="relative isolate flex flex-col gap-0.5 border-r border-hairline bg-pane px-3 py-5"
    >
      <HoverGlide
        rows="button:not([aria-current])"
        className="rounded-[10px] bg-[color-mix(in_oklab,var(--ink)_4%,transparent)]"
      />
      <h1 className="px-2.5 pb-3.5 text-[18px] leading-6 font-[650] tracking-[-0.015em] text-ink">
        Settings
      </h1>
      {TABS.filter((tab) => props.hasWorkspace || !tab.needsWorkspace).map((tab) => (
        <button
          key={tab.id}
          type="button"
          aria-current={tab.id === props.tab ? "page" : undefined}
          onClick={() => props.onOpen(tab.id)}
          className="flex h-9 cursor-pointer items-center gap-[11px] rounded-[10px] px-2.5 text-[14px] font-medium text-ink-secondary aria-[current]:bg-[color-mix(in_oklab,var(--ink)_7%,transparent)] aria-[current]:font-semibold aria-[current]:text-ink"
        >
          {tab.icon}
          {tab.name}
        </button>
      ))}
      <PaneDivider pane="settings" label="Resize settings" edge="right" />
    </nav>
  );
}

function OpenPage(props: {
  readonly ws: Workspace;
  readonly page: SettingsPage;
  readonly leftSource: ConfiguredSourceId | undefined;
  readonly isWatchingTrim: boolean;
  readonly onWatchTrimChange: (watching: boolean) => void;
  readonly onOpen: (page: SettingsPage) => void;
}) {
  const { ws, page, onOpen } = props;
  switch (page) {
    case "look":
      return <SettingsLookPage ws={ws} />;
    case "sources":
      return <SettingsSourcesPage ws={ws} leftSource={props.leftSource} onOpen={onOpen} />;
    case "mac":
      return (
        <SettingsMacPage
          ws={ws}
          isWatchingTrim={props.isWatchingTrim}
          onWatchTrimChange={props.onWatchTrimChange}
        />
      );
    case "safety":
      return <SettingsSafetyPage ws={ws} />;
    case "mail":
    case "calendar":
    case "notes":
    case "reminders":
    case "teams":
    case "slack":
    case "whatsapp":
      return (
        <SettingsSourcePage key={page} ws={ws} source={page} onBack={() => onOpen("sources")} />
      );
  }
}

/** Settings: the pages at the left, and plain rows with a switch or choice that works at once. */
export function SettingsModal({
  ws,
  onClose,
}: {
  readonly ws: Workspace;
  readonly onClose: () => void;
}) {
  const [{ page, leftSource }, setPlace] = useState<{
    readonly page: SettingsPage;
    readonly leftSource?: ConfiguredSourceId | undefined;
  }>({ page: ws.settingsPage });
  const [isWatchingTrim, setIsWatchingTrim] = useState(false);
  const openSource = isSourcePage(page) ? page : undefined;
  const tab = isSourcePage(page) ? "sources" : page;
  const open = (next: SettingsPage) => {
    setPlace({ page: next, leftSource: openSource });
  };
  return (
    <OverlayShell
      title="Settings"
      widthClass="w-[836px]"
      heightClass="h-[min(624px,calc(100vh-32px))]"
      onClose={onClose}
      onEscape={openSource !== undefined ? () => open("sources") : undefined}
    >
      <div className="airdust-settings grid min-h-0 flex-1 grid-cols-[min(var(--chosen-settings,196px),40%)_minmax(0,1fr)]">
        <SettingsNav tab={tab} hasWorkspace={ws.snapshot !== null} onOpen={open} />
        <SettingsCloseContext value={onClose}>
          <OpenPage
            ws={ws}
            page={page}
            leftSource={leftSource}
            isWatchingTrim={isWatchingTrim}
            onWatchTrimChange={setIsWatchingTrim}
            onOpen={open}
          />
        </SettingsCloseContext>
      </div>
    </OverlayShell>
  );
}
