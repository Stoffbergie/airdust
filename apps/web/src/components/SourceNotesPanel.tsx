import { useState } from "react";

import { openDesktopSystemSettings } from "../lib/desktopHost.ts";
import type {
  NotesSourceConfig,
  NoteSummaryView,
  SystemPermissionsState,
} from "../lib/workspaceTypes.ts";
import { SourceSetupShell } from "./SourceSetupShell.tsx";
import { SourceSetupTitle } from "./SourceSetupTitle.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { CheckBox } from "./ui/check-box.tsx";

interface SourceNotesPanelProps {
  readonly daemonMode: "live" | "local-fixtures";
  readonly permissions: SystemPermissionsState;
  readonly notes: ReadonlyArray<NoteSummaryView>;
  readonly initialConfig: NotesSourceConfig;
  readonly fromSettings: boolean;
  readonly onBack: () => void;
  readonly onSave: (config: NotesSourceConfig) => void;
}

const FIXTURE_NOTE_FOLDERS = [
  { id: "work" as const, name: "Work notes", meta: "48 notes" },
  { id: "meetings" as const, name: "Meeting notes", meta: "31 notes" },
  { id: "personal" as const, name: "Personal", meta: "Excluded by default" },
];

function summarizeLiveFolders(
  notes: ReadonlyArray<NoteSummaryView>,
): Array<{ readonly name: string; readonly count: number }> {
  const counts = new Map<string, number>();
  for (const note of notes.filter(({ isOwn }) => !isOwn)) {
    counts.set(note.folderName, (counts.get(note.folderName) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);
}

function NotesFoldersSection(props: {
  readonly isLive: boolean;
  readonly fdaDenied: boolean;
  readonly liveFolders: ReadonlyArray<{ readonly name: string; readonly count: number }>;
  readonly folders: NotesSourceConfig["folders"];
  readonly onToggle: (key: keyof NotesSourceConfig["folders"]) => void;
}) {
  if (props.fdaDenied) {
    return (
      <div className="mb-4 rounded-[11px] border border-hairline-strong bg-surface-subtle p-4 text-[13px]">
        <div className="font-medium text-ink">Grant Full Disk Access to read Apple Notes</div>
        <div className="mt-2.5">
          <ActionButton
            tone="secondary"
            size="sm"
            onClick={() => void openDesktopSystemSettings("full-disk-access")}
          >
            Open Full Disk Access
          </ActionButton>
        </div>
      </div>
    );
  }
  if (props.isLive) {
    return (
      <div className="mb-4 max-h-[190px] overflow-y-auto rounded-[11px] border border-hairline-strong bg-surface-subtle">
        {props.liveFolders.length === 0 ? (
          <div className="px-4 py-3 text-[13px] text-ink-muted">
            No unlocked Apple Notes found in your local NoteStore yet.
          </div>
        ) : (
          props.liveFolders.map((folder) => (
            <div
              key={folder.name}
              className="flex items-center justify-between border-b border-hairline px-4 py-2.5 text-[13.5px] last:border-b-0"
            >
              <span className="font-medium text-ink">
                {folder.name}
                <span className="ml-2 text-[12px] font-normal text-ink-muted">
                  {folder.count} {folder.count === 1 ? "note" : "notes"}
                </span>
              </span>
              <span className="text-[12px] text-ok">Indexed</span>
            </div>
          ))
        )}
        <div className="flex items-center justify-between border-t border-hairline px-4 py-2.5 text-[13px]">
          <span className="text-ink-muted">Include folders named Personal or Private</span>
          <CheckBox
            checked={props.folders.personal}
            onChange={() => props.onToggle("personal")}
            label="Include Personal folders"
          />
        </div>
      </div>
    );
  }
  return (
    <div className="mb-4 overflow-hidden rounded-[11px] border border-hairline-strong bg-surface-subtle">
      {FIXTURE_NOTE_FOLDERS.map((item) => (
        <div
          key={item.id}
          className="flex items-center justify-between border-b border-hairline px-4 py-2.5 text-[13.5px] last:border-b-0"
        >
          <span className={item.id === "personal" ? "text-ink-muted" : "font-medium text-ink"}>
            {item.name}
            <span className="ml-2 text-[12px] font-normal text-ink-muted">{item.meta}</span>
          </span>
          <CheckBox
            checked={props.folders[item.id]}
            onChange={() => props.onToggle(item.id)}
            label={item.name}
          />
        </div>
      ))}
    </div>
  );
}

/** Apple Notes setup panel displaying real local folders and Full Disk Access state. */
export function SourceNotesPanel({
  daemonMode,
  permissions,
  notes,
  initialConfig,
  fromSettings,
  onBack,
  onSave,
}: SourceNotesPanelProps) {
  const isLive = daemonMode === "live";
  const fdaDenied = isLive && permissions.fullDiskAccess === "denied";
  const [folders, setFolders] = useState(initialConfig.folders);
  const [placement, setPlacement] = useState<"search" | "sidebar">(initialConfig.placement);
  const liveFolders = summarizeLiveFolders(notes);

  const toggle = (key: keyof typeof folders) => {
    setFolders((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <SourceSetupShell stepIndex={fromSettings ? undefined : 1} onClose={onBack}>
      <SourceSetupTitle source="notes">Configure Apple Notes</SourceSetupTitle>
      <p className="mb-5 text-[13.5px] leading-5 text-ink-secondary">
        Index local Apple Notes folders read-only on this Mac so you and authorized agents can
        search them instantly.
      </p>
      <div className="mb-1.5 flex items-center justify-between text-[12px]">
        <span className="font-semibold text-ink-muted">Folders on this Mac</span>
        {fdaDenied ? (
          <span className="font-medium text-ink-muted">Full Disk Access required</span>
        ) : (
          <span className="font-semibold text-ok">Access granted</span>
        )}
      </div>
      <NotesFoldersSection
        isLive={isLive}
        fdaDenied={fdaDenied}
        liveFolders={liveFolders}
        folders={folders}
        onToggle={toggle}
      />
      <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">
        Where Apple notes appear
      </div>
      <div className="grid grid-cols-2 gap-2">
        {(
          [
            {
              id: "search",
              title: "Search & agents only",
              desc: "Available in ⌘K and connected agents. Notes only lists what you write in Airdust.",
            },
            {
              id: "sidebar",
              title: "Show in Notes",
              desc: "Listed together with the notes you write in Airdust.",
            },
          ] as const
        ).map((opt) => (
          <button
            key={opt.id}
            type="button"
            onClick={() => setPlacement(opt.id)}
            className={`cursor-pointer rounded-[10px] border-[1.5px] p-3 text-left transition-colors ${
              placement === opt.id
                ? "border-accent bg-surface-selected"
                : "border-hairline-strong bg-[var(--sheet-canvas)]"
            }`}
          >
            <div className="text-[13.5px] font-semibold text-ink">{opt.title}</div>
            <div className="mt-1 text-[12px] leading-[17px] text-ink-muted">{opt.desc}</div>
          </button>
        ))}
      </div>
      <div className="mt-auto flex items-center justify-between pt-5">
        <ActionButton tone="secondary" size="lg" onClick={onBack}>
          Back
        </ActionButton>
        <ActionButton
          tone="primary"
          size="lg"
          onClick={() =>
            onSave({
              folders: isLive ? { ...folders, work: true, meetings: true } : folders,
              placement,
            })
          }
        >
          Save &amp; return
        </ActionButton>
      </div>
    </SourceSetupShell>
  );
}
