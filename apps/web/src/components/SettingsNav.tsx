import { ArrowDownToLine, Bell, Reply, SlidersHorizontal } from "lucide-react";
import type { ReactNode } from "react";

import { CHAT_SOURCE_NAMES } from "@airdust/shared/chatSources";

import type { useAirdustWorkspace } from "../lib/useAirdustWorkspace.ts";
import type {
  ConfiguredSourceId,
  SettingsPage,
  SourceStatusSummary,
} from "../lib/workspaceTypes.ts";
import { HoverGlide } from "./ui/hover-glide.tsx";
import { PaneDivider } from "./ui/pane-divider.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

function HalfCircleIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9.5" stroke="currentColor" strokeWidth="1.7" />
      <path d="M12 2.5a9.5 9.5 0 0 1 0 19z" fill="currentColor" />
    </svg>
  );
}

const ICON = { size: 17, strokeWidth: 1.7, "aria-hidden": true } as const;

const PAGES: ReadonlyArray<{
  readonly id: Exclude<SettingsPage, ConfiguredSourceId>;
  readonly name: string;
  readonly icon: ReactNode;
  readonly needsWorkspace: boolean;
}> = [
  {
    id: "general",
    name: "General",
    icon: <SlidersHorizontal {...ICON} />,
    needsWorkspace: false,
  },
  { id: "look", name: "Look", icon: <HalfCircleIcon />, needsWorkspace: false },
  { id: "notifications", name: "Notifications", icon: <Bell {...ICON} />, needsWorkspace: true },
  { id: "replies", name: "Replies", icon: <Reply {...ICON} />, needsWorkspace: true },
  { id: "offline", name: "Offline", icon: <ArrowDownToLine {...ICON} />, needsWorkspace: true },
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
            icon={entry.icon}
            isOpen={entry.id === page}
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
