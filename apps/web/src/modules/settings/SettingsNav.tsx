import type { ReactNode } from "react";

import { CHAT_SOURCE_NAMES } from "@airdust/shared/accounts/chatSources";

import { HoverGlide } from "../../ui/hover-glide.tsx";
import { Icon, type FillableIconName } from "../../ui/icons/icon.tsx";
import { SourceBrandIcon } from "../../ui/icons/source-brand-icon.tsx";
import { PaneDivider } from "../../ui/pane-divider.tsx";
import type { useAirdustWorkspace } from "../../workspace/useAirdustWorkspace.ts";
import type {
  ConfiguredSourceId,
  SettingsPage,
  SourceStatusSummary,
} from "../../workspace/workspaceTypes.ts";

const PAGES: ReadonlyArray<{
  readonly id: Exclude<SettingsPage, ConfiguredSourceId>;
  readonly name: string;
  readonly icon: FillableIconName;
  readonly needsWorkspace: boolean;
}> = [
  {
    id: "general",
    name: "General",
    icon: "sliders",
    needsWorkspace: false,
  },
  { id: "look", name: "Look", icon: "contrast", needsWorkspace: false },
  { id: "notifications", name: "Notifications", icon: "bell", needsWorkspace: true },
  { id: "replies", name: "Replies", icon: "chat", needsWorkspace: true },
  { id: "offline", name: "Offline", icon: "cloud-off", needsWorkspace: true },
  { id: "agents", name: "Agents", icon: "agent", needsWorkspace: true },
];

const APP_NAMES: Readonly<Record<ConfiguredSourceId, string>> = {
  ...CHAT_SOURCE_NAMES,
  mail: "Mail",
  calendar: "Calendar",
  notes: "Notes",
  reminders: "Reminders",
};

/** What an app in the list asks of the person, in a word or two. Nothing while it is well or off. */
function describeNeed({ state, freshness }: SourceStatusSummary): string | undefined {
  if (state === "off") return undefined;
  if (freshness === "reconnect_required") return "Sign in";
  if (freshness === "permission_required") return "No access";
  return undefined;
}

function NavButton(props: {
  readonly name: string;
  readonly icon: ReactNode;
  readonly isOpen: boolean;
  readonly isMuted?: boolean;
  readonly need?: string | undefined;
  readonly onOpen: () => void;
}) {
  const { isMuted = false, need } = props;
  return (
    <button
      type="button"
      aria-current={props.isOpen ? "page" : undefined}
      onClick={props.onOpen}
      className={`flex min-h-[34px] w-full shrink-0 cursor-pointer items-center gap-[11px] rounded-[9px] px-2.5 py-1 text-left text-[14px] font-medium aria-[current]:bg-ink/10 aria-[current]:font-semibold aria-[current]:text-ink ${isMuted ? "text-ink-muted" : "text-ink-secondary"}`}
    >
      <span
        className={`flex w-[18px] shrink-0 items-center justify-center ${isMuted ? "opacity-45 grayscale" : ""}`}
      >
        {props.icon}
      </span>
      <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-2">
        <span className="max-w-full truncate">{props.name}</span>
        {need !== undefined && (
          <span
            className={`shrink-0 text-[12.5px] font-medium ${props.isOpen ? "text-[color-mix(in_oklab,var(--overlap)_75%,var(--ink))]" : "text-overlap"}`}
          >
            {need}
          </span>
        )}
      </span>
    </button>
  );
}

/** The pages of Settings, and under them every app with its own page. */
export function SettingsNav(props: {
  readonly ws: ReturnType<typeof useAirdustWorkspace>;
  readonly page: SettingsPage;
  readonly onOpen: (page: SettingsPage) => void;
}) {
  const { ws, page, onOpen } = props;
  const hasWorkspace = ws.snapshot !== null;
  const agentNeed = ws.snapshot?.agentKeyProblem === undefined ? undefined : "Paused";
  return (
    <nav
      aria-label="Settings"
      className="relative flex min-h-0 flex-col border-r border-hairline bg-pane"
    >
      <div className="relative isolate flex min-h-0 flex-1 [scrollbar-width:none] flex-col gap-0.5 overflow-y-auto px-3 py-5">
        <HoverGlide rows="button:not([aria-current])" className="rounded-[9px] bg-ink/4" />
        <h1 className="px-2.5 pb-3.5 text-[18px] leading-6 font-[650] tracking-[-0.015em] text-ink">
          Settings
        </h1>
        {PAGES.filter((entry) => hasWorkspace || !entry.needsWorkspace).map((entry) => (
          <NavButton
            key={entry.id}
            name={entry.name}
            icon={<Icon name={entry.icon} filled={entry.id === page} />}
            isOpen={entry.id === page}
            need={entry.id === "agents" ? agentNeed : undefined}
            onOpen={() => onOpen(entry.id)}
          />
        ))}
        {ws.sources.length > 0 && (
          <h2 className="px-2.5 pt-[18px] pb-1.5 text-[12.5px] leading-[18px] font-medium text-ink-muted">
            Apps
          </h2>
        )}
        {ws.sources.map((source) => {
          const need = describeNeed(source);
          return (
            <NavButton
              key={source.id}
              name={APP_NAMES[source.id]}
              icon={<SourceBrandIcon kind={source.id} size={18} />}
              isOpen={source.id === page}
              isMuted={source.state !== "on" && need === undefined}
              need={need}
              onOpen={() => onOpen(source.id)}
            />
          );
        })}
      </div>
      <PaneDivider pane="settings" label="Resize settings" edge="right" />
    </nav>
  );
}
