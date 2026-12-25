import { useState } from "react";

import { openDesktopSystemSettings } from "../lib/desktopHost.ts";
import type {
  RemindersSourceConfig,
  ReminderSummaryView,
  SystemPermissionsState,
} from "../lib/workspaceTypes.ts";
import { SourceSetupShell } from "./SourceSetupShell.tsx";
import { SourceSetupTitle } from "./SourceSetupTitle.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { CheckBox } from "./ui/check-box.tsx";
import { SetupFooter } from "./ui/setup-footer.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

interface SourceRemindersPanelProps {
  readonly daemonMode: "live" | "local-fixtures";
  readonly permissions: SystemPermissionsState;
  readonly reminders: ReadonlyArray<ReminderSummaryView>;
  readonly initialConfig: RemindersSourceConfig;
  readonly fromSettings: boolean;
  readonly onBack: () => void;
  readonly onSave: (config: RemindersSourceConfig) => void;
}

const FIXTURE_LISTS = [
  { id: "work" as const, name: "Work tasks", meta: "12 open" },
  { id: "followups" as const, name: "Follow-ups", meta: "4 open" },
  { id: "personal" as const, name: "Personal", meta: "Excluded by default" },
];

function summarizeLiveLists(
  reminders: ReadonlyArray<ReminderSummaryView>,
): Array<{ readonly name: string; readonly openCount: number }> {
  const counts = new Map<string, number>();
  for (const rem of reminders) {
    const prev = counts.get(rem.listName) ?? 0;
    counts.set(rem.listName, prev + (rem.completed ? 0 : 1));
  }
  return Array.from(counts.entries())
    .map(([name, openCount]) => ({ name, openCount }))
    .sort((a, b) => b.openCount - a.openCount);
}

function RemindersListsCard(props: {
  readonly isLive: boolean;
  readonly granted: boolean;
  readonly liveLists: ReadonlyArray<{ readonly name: string; readonly openCount: number }>;
  readonly lists: RemindersSourceConfig["lists"];
  readonly onToggle: (key: keyof RemindersSourceConfig["lists"]) => void;
}) {
  if (props.isLive) {
    return (
      <div className="mb-4 max-h-[180px] overflow-y-auto rounded-[11px] border border-hairline-strong bg-surface-subtle">
        {props.liveLists.length === 0 ? (
          <div className="px-4 py-3 text-[13px] text-ink-muted">
            No Apple Reminders lists found in local storage yet.
          </div>
        ) : (
          props.liveLists.map((item) => (
            <div
              key={item.name}
              className="flex items-center justify-between border-b border-hairline px-4 py-2.5 text-[13.5px] last:border-b-0"
            >
              <span className="font-medium text-ink">
                {item.name}
                <span className="ml-2 text-[12px] font-normal text-ink-muted">
                  {item.openCount} open
                </span>
              </span>
              <span className="text-[12px] text-ok">Indexed</span>
            </div>
          ))
        )}
        <div className="flex items-center justify-between border-t border-hairline px-4 py-2.5 text-[13px]">
          <span className="text-ink-muted">Include lists named Personal or Private</span>
          <CheckBox
            checked={props.lists.personal}
            onChange={() => props.onToggle("personal")}
            label="Include Personal lists"
            disabled={!props.granted}
          />
        </div>
      </div>
    );
  }
  return (
    <div className="mb-4 overflow-hidden rounded-[11px] border border-hairline-strong bg-surface-subtle">
      {FIXTURE_LISTS.map((item) => (
        <div
          key={item.id}
          className="flex items-center justify-between border-b border-hairline px-4 py-2.5 text-[13.5px] last:border-b-0"
        >
          <span className={item.id === "personal" ? "text-ink-muted" : "font-medium text-ink"}>
            {item.name}
            <span className="ml-2 text-[12px] font-normal text-ink-muted">{item.meta}</span>
          </span>
          <CheckBox
            checked={props.lists[item.id]}
            onChange={() => props.onToggle(item.id)}
            label={item.name}
            disabled={!props.granted}
          />
        </div>
      ))}
    </div>
  );
}

/** Apple Reminders setup panel displaying real local lists and Full Disk Access state. */
export function SourceRemindersPanel({
  daemonMode,
  permissions,
  reminders,
  initialConfig,
  fromSettings,
  onBack,
  onSave,
}: SourceRemindersPanelProps) {
  const isLive = daemonMode === "live";
  const [fixtureGranted, setFixtureGranted] = useState(initialConfig.granted);
  const granted = isLive ? permissions.fullDiskAccess !== "denied" : fixtureGranted;
  const [lists, setLists] = useState(initialConfig.lists);
  const [surfaceInInbox, setSurfaceInInbox] = useState(initialConfig.surfaceInInbox);
  const liveLists = summarizeLiveLists(reminders);

  const toggle = (key: keyof typeof lists) => {
    setLists((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <SourceSetupShell stepIndex={fromSettings ? undefined : 1} onClose={onBack}>
      <SourceSetupTitle source="reminders">Configure Apple Reminders</SourceSetupTitle>
      <p className="mb-5 text-[13.5px] leading-5 text-ink-secondary">
        Keep due tasks searchable and optionally surface them in your Unified Inbox.
      </p>
      <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">Reminders access</div>
      <div className="mb-4 overflow-hidden rounded-[11px] border border-hairline-strong bg-surface-subtle">
        <div className="flex items-center justify-between px-4 py-2.5 text-[13.5px]">
          <span className="font-medium text-ink">Apple Reminders on this Mac</span>
          {granted ? (
            <span className="text-[12px] font-semibold text-ok">Access granted</span>
          ) : (
            <ActionButton
              tone="secondary"
              size="sm"
              onClick={() => {
                if (isLive) void openDesktopSystemSettings("full-disk-access");
                else setFixtureGranted(true);
              }}
            >
              {isLive ? "Open Full Disk Access" : "Allow access"}
            </ActionButton>
          )}
        </div>
      </div>
      <div className={granted ? "" : "pointer-events-none opacity-45"}>
        <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">Lists on this Mac</div>
        <RemindersListsCard
          isLive={isLive}
          granted={granted}
          liveLists={liveLists}
          lists={lists}
          onToggle={toggle}
        />
        <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">Inbox delivery</div>
        <div className="overflow-hidden rounded-[11px] border border-hairline-strong bg-surface-subtle">
          <div className="flex items-center justify-between px-4 py-2.5 text-[13.5px] text-ink">
            <span>Show due reminders in Unified Inbox</span>
            <ToggleSwitch
              checked={surfaceInInbox}
              onChange={setSurfaceInInbox}
              label="Show due reminders in Unified Inbox"
              disabled={!granted}
            />
          </div>
        </div>
      </div>
      <SetupFooter
        onBack={onBack}
        onSkip={onBack}
        onSaveReturn={() =>
          onSave({
            granted,
            lists: isLive ? { ...lists, work: true, followups: true } : lists,
            surfaceInInbox,
          })
        }
        disabledLabel="Grant access to save"
        isDisabled={!granted}
      />
    </SourceSetupShell>
  );
}
