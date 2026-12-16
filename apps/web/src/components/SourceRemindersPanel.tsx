import { useState } from "react";

import type { RemindersSourceConfig } from "../lib/workspaceTypes.ts";
import { SourceSetupShell } from "./SourceSetupShell.tsx";
import { CheckBox } from "./ui/check-box.tsx";
import { SetupFooter } from "./ui/setup-footer.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

interface SourceRemindersPanelProps {
  readonly initialConfig: RemindersSourceConfig;
  readonly onBack: () => void;
  readonly onSave: (config: RemindersSourceConfig) => void;
}

const REMINDER_LISTS = [
  { id: "work" as const, name: "Work tasks", meta: "12 open" },
  { id: "followups" as const, name: "Follow-ups", meta: "4 open" },
  { id: "personal" as const, name: "Personal", meta: "Excluded by default" },
];

export function SourceRemindersPanel({ initialConfig, onBack, onSave }: SourceRemindersPanelProps) {
  const [granted, setGranted] = useState(initialConfig.granted);
  const [lists, setLists] = useState(initialConfig.lists);
  const [surfaceInInbox, setSurfaceInInbox] = useState(initialConfig.surfaceInInbox);

  const toggle = (key: keyof typeof lists) => {
    setLists((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <SourceSetupShell>
      <h1 className="text-[24px] leading-[30px] font-semibold tracking-[-0.025em] text-ink">
        Configure Apple Reminders
      </h1>
      <p className="mt-1.5 mb-5 text-[13.5px] leading-5 text-ink-secondary">
        Keep due tasks searchable and optionally surface them in your Unified Inbox.
      </p>

      <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">Reminders access</div>
      <div className="mb-4 overflow-hidden rounded-[11px] border border-hairline-strong bg-surface-subtle">
        <div className="flex items-center justify-between px-4 py-2.5 text-[13.5px]">
          <span className="font-medium text-ink">Apple Reminders on this Mac</span>
          {granted ? (
            <span className="text-[12px] font-semibold text-ok">Access granted</span>
          ) : (
            <button
              type="button"
              onClick={() => setGranted(true)}
              className="h-7 cursor-pointer rounded-[7px] border border-accent/35 bg-[var(--sheet-canvas)] px-3 text-[12px] font-semibold text-accent-deep"
            >
              Allow access
            </button>
          )}
        </div>
      </div>

      <div className={granted ? "" : "pointer-events-none opacity-45"}>
        <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">Lists to include</div>
        <div className="mb-4 overflow-hidden rounded-[11px] border border-hairline-strong bg-surface-subtle">
          {REMINDER_LISTS.map((item) => (
            <div
              key={item.id}
              className="flex items-center justify-between border-b border-hairline px-4 py-2.5 text-[13.5px] last:border-b-0"
            >
              <span className={item.id === "personal" ? "text-ink-muted" : "font-medium text-ink"}>
                {item.name}
                <span className="ml-2 text-[12px] font-normal text-ink-muted">{item.meta}</span>
              </span>
              <CheckBox
                checked={lists[item.id]}
                onChange={() => toggle(item.id)}
                label={item.name}
                disabled={!granted}
              />
            </div>
          ))}
        </div>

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
        onSaveReturn={() => onSave({ granted, lists, surfaceInInbox })}
        disabledLabel="Allow access to save"
        isDisabled={!granted}
      />
    </SourceSetupShell>
  );
}
