import { OverlayShell } from "./ui/overlay-shell.tsx";

interface SnoozeModalProps {
  readonly onPick: (label: string) => void;
  readonly onClose: () => void;
}

const SNOOZE_OPTIONS = [
  { label: "After Dentist", detail: "Today, 11:45" },
  { label: "Later today", detail: "Today, 15:00" },
  { label: "Tomorrow morning", detail: "Wed, 09:00" },
  { label: "Next week", detail: "Mon, 09:00" },
];

export function SnoozeModal({ onPick, onClose }: SnoozeModalProps) {
  return (
    <OverlayShell onClose={onClose} title="Snooze until" widthClass="w-[340px]">
      <header className="flex h-11 items-center justify-between border-b border-hairline px-4">
        <span className="text-[13.5px] font-semibold text-ink">Snooze until</span>
        <button
          type="button"
          onClick={onClose}
          className="cursor-pointer text-[12px] text-ink-muted hover:text-ink"
        >
          Esc
        </button>
      </header>
      <div className="p-2">
        {SNOOZE_OPTIONS.map((opt) => (
          <button
            key={opt.label}
            type="button"
            onClick={() => onPick(opt.detail)}
            className="airdust-row flex h-10 w-full cursor-pointer items-center justify-between rounded-[8px] px-3 text-[13.5px]"
          >
            <span className="font-medium text-ink">{opt.label}</span>
            <span className="text-[12px] text-ink-muted tabular-nums">{opt.detail}</span>
          </button>
        ))}
      </div>
    </OverlayShell>
  );
}
