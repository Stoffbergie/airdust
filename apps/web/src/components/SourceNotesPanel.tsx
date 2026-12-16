import { useState } from "react";

import type { NotesSourceConfig } from "../lib/workspaceTypes.ts";
import { SourceSetupShell } from "./SourceSetupShell.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { CheckBox } from "./ui/check-box.tsx";

interface SourceNotesPanelProps {
  readonly initialConfig: NotesSourceConfig;
  readonly onBack: () => void;
  readonly onSave: (config: NotesSourceConfig) => void;
}

export function SourceNotesPanel({ initialConfig, onBack, onSave }: SourceNotesPanelProps) {
  const [folders, setFolders] = useState(initialConfig.folders);
  const [placement, setPlacement] = useState<"search" | "sidebar">(initialConfig.placement);

  const toggle = (key: keyof typeof folders) => {
    setFolders((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <SourceSetupShell>
      <h1 className="text-[24px] leading-[30px] font-semibold tracking-[-0.025em] text-ink">
        Configure Apple Notes
      </h1>
      <p className="mt-1.5 mb-5 text-[13.5px] leading-5 text-ink-secondary">
        Index selected folders read-only on this Mac so you and your agents can find notes in
        milliseconds.
      </p>

      <div className="mb-1.5 flex items-center justify-between text-[12px]">
        <span className="font-semibold text-ink-muted">Folders to index</span>
        <span className="font-semibold text-ok">Access granted</span>
      </div>
      <div className="mb-4 overflow-hidden rounded-[11px] border border-hairline-strong bg-surface-subtle">
        {(
          [
            { id: "work", name: "Work notes", meta: "48 notes" },
            { id: "meetings", name: "Meeting notes", meta: "31 notes" },
            { id: "personal", name: "Personal", meta: "Excluded by default" },
          ] as const
        ).map((item) => (
          <div
            key={item.id}
            className="flex items-center justify-between border-b border-hairline px-4 py-2.5 text-[13.5px] last:border-b-0"
          >
            <span className={item.id === "personal" ? "text-ink-muted" : "font-medium text-ink"}>
              {item.name}
              <span className="ml-2 text-[12px] font-normal text-ink-muted">{item.meta}</span>
            </span>
            <CheckBox
              checked={folders[item.id]}
              onChange={() => toggle(item.id)}
              label={item.name}
            />
          </div>
        ))}
      </div>

      <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">Where notes appear</div>
      <div className="grid grid-cols-2 gap-2">
        {(
          [
            {
              id: "search",
              title: "Search & agents only",
              desc: "Available in ⌘K and connected agents without adding sidebar items.",
            },
            {
              id: "sidebar",
              title: "Show in sidebar",
              desc: "Browse indexed notes directly inside Airdust.",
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
        <ActionButton tone="primary" size="lg" onClick={() => onSave({ folders, placement })}>
          Save &amp; return
        </ActionButton>
      </div>
    </SourceSetupShell>
  );
}
