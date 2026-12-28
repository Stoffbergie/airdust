import { ChevronLeft } from "lucide-react";
import { useEffect, useRef } from "react";

import { isChatSource } from "@airdust/shared/chatSources";

import { setSourceOn } from "../lib/sourceSettings.ts";
import type { useAirdustWorkspace } from "../lib/useAirdustWorkspace.ts";
import { cancelChatSignInSource } from "../lib/useChatSignIn.ts";
import { useOptimisticToggle } from "../lib/useOptimisticToggle.ts";
import type { ConfiguredSourceId } from "../lib/workspaceTypes.ts";
import { SettingsCalendarRows } from "./SettingsCalendarRows.tsx";
import { SettingsChatRows } from "./SettingsChatRows.tsx";
import { SettingsMailRows } from "./SettingsMailRows.tsx";
import { SettingsNotesRows } from "./SettingsNotesRows.tsx";
import { SettingsRemindersRows } from "./SettingsRemindersRows.tsx";
import { SettingsPageFrame } from "./ui/settings-page-frame.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

function SourceRows({
  ws,
  source,
}: {
  readonly ws: Workspace;
  readonly source: ConfiguredSourceId;
}) {
  switch (source) {
    case "mail":
      return <SettingsMailRows ws={ws} />;
    case "calendar":
      return <SettingsCalendarRows ws={ws} />;
    case "notes":
      return <SettingsNotesRows ws={ws} />;
    case "reminders":
      return <SettingsRemindersRows ws={ws} />;
    case "teams":
    case "slack":
    case "whatsapp":
      return <SettingsChatRows ws={ws} source={source} />;
  }
}

function BackButton({ onClick }: { readonly onClick: () => void }) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  useEffect(() => buttonRef.current?.focus({ preventScroll: true }), []);
  return (
    <button
      ref={buttonRef}
      type="button"
      aria-label="Back to all sources"
      onClick={onClick}
      className="airdust-press -mr-1 -ml-2 inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-[10px] text-ink-secondary hover:bg-soft hover:text-ink"
    >
      <ChevronLeft size={19} strokeWidth={2} aria-hidden="true" />
    </button>
  );
}

/** One app: what of it Airdust reads, with a switch for all of it beside its name. */
export function SettingsSourcePage(props: {
  readonly ws: Workspace;
  readonly source: ConfiguredSourceId;
  readonly onBack: () => void;
}) {
  const { ws, source } = props;
  const summary = ws.sources.find((entry) => entry.id === source);
  const state = summary?.state ?? "on";
  const name = summary?.name ?? "";
  const { checked: isOn, toggle: toggleSource } = useOptimisticToggle({
    key: source,
    value: state === "on",
    revision: ws.revision,
    onToggle: (next) => {
      if (!next && isChatSource(source)) {
        cancelChatSignInSource(source);
      }
      return setSourceOn(source, next);
    },
  });
  const isLocked =
    state !== "signed_out" &&
    !isOn &&
    (state === "on" || ws.sourceConfigs?.[source].isOff === true);
  return (
    <SettingsPageFrame
      title={name}
      lead={
        <>
          <BackButton onClick={props.onBack} />
          <SourceBrandIcon kind={source} size={26} />
        </>
      }
      action={
        state !== "signed_out" && (
          <ToggleSwitch checked={isOn} onChange={toggleSource} label={`Use ${name}`} />
        )
      }
    >
      {summary?.notice !== undefined && (
        <p className="pb-2 text-[13.5px] leading-5 text-ink-muted">{summary.notice}</p>
      )}
      <div inert={isLocked} className={isLocked ? "airdust-source-off" : ""}>
        <SourceRows ws={ws} source={source} />
      </div>
    </SettingsPageFrame>
  );
}
