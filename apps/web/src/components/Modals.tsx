import type { UserProfile } from "@teamdust/contracts";
import { initialsFromLabel } from "@teamdust/shared/avatarMri";
import { Check, X } from "lucide-react";
import { useEffect, useState } from "react";

interface NewChatModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onSearchPeople: (query: string) => Promise<ReadonlyArray<UserProfile>>;
  readonly onCreateChat: (payload: {
    readonly memberMris: ReadonlyArray<string>;
    readonly topic?: string | undefined;
    readonly initialMessage?: string | undefined;
  }) => Promise<boolean>;
}

export function NewChatModal({ open, onClose, onSearchPeople, onCreateChat }: NewChatModalProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ReadonlyArray<UserProfile>>([]);
  const [selected, setSelected] = useState<ReadonlyArray<UserProfile>>([]);
  const [topic, setTopic] = useState("");
  const [initialMessage, setInitialMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const trimmed = query.trim() || "a";
    void onSearchPeople(trimmed).then((list) => {
      if (!cancelled) setResults(list);
    });
    return () => {
      cancelled = true;
    };
  }, [onSearchPeople, open, query]);

  if (!open) return null;

  const toggleMember = (person: UserProfile) => {
    setSelected((prev) =>
      prev.some((p) => p.mri === person.mri)
        ? prev.filter((p) => p.mri !== person.mri)
        : [...prev, person],
    );
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (selected.length === 0 || submitting) return;
    setSubmitting(true);
    setCreateError(null);
    const ok = await onCreateChat({
      memberMris: selected.map((p) => p.mri),
      topic: topic.trim() || undefined,
      initialMessage: initialMessage.trim() || undefined,
    });
    setSubmitting(false);
    if (!ok) {
      setCreateError("Could not start chat. Please try again.");
      return;
    }
    setSelected([]);
    setTopic("");
    setInitialMessage("");
    setQuery("");
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="New chat"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-start justify-center bg-[var(--scrim)] px-4 pt-20"
    >
      <form
        onClick={(event) => event.stopPropagation()}
        onSubmit={(event) => void handleSubmit(event)}
        className="w-full max-w-md rounded-xl border border-[var(--popover-border)] bg-[var(--popover)] p-4 shadow-[var(--shadow-popover)]"
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-[15px] font-semibold text-[var(--fg)]">New chat</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded p-1 text-[var(--icon)] hover:bg-[var(--soft)]"
          >
            <X className="size-4" />
          </button>
        </div>

        {createError !== null ? (
          <div className="mb-2.5 rounded-md bg-[var(--danger)]/10 px-3 py-1.5 text-[12.5px] text-[var(--danger)]">
            {createError}
          </div>
        ) : null}

        <input
          type="text"
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search people by name or email..."
          className="mb-2.5 w-full rounded-md border border-[var(--hairline-strong)] bg-[var(--faint)] px-3 py-1.5 text-[13px] text-[var(--fg)] outline-none focus:border-[var(--accent)]"
        />

        {selected.length > 0 ? (
          <div className="mb-2.5 flex flex-wrap gap-1.5">
            {selected.map((person) => (
              <button
                key={person.mri}
                type="button"
                onClick={() => toggleMember(person)}
                className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[12px] font-medium text-[var(--fg)]"
              >
                {person.displayName}
                <X className="size-3" />
              </button>
            ))}
          </div>
        ) : null}

        <div className="mb-3 max-h-44 space-y-1 overflow-y-auto rounded-md border border-[var(--hairline)] p-1">
          {results.map((person) => {
            const picked = selected.some((p) => p.mri === person.mri);
            return (
              <button
                key={person.mri}
                type="button"
                onClick={() => toggleMember(person)}
                className="flex w-full items-center gap-2.5 rounded px-2.5 py-1.5 text-left hover:bg-[var(--soft)]"
              >
                <div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-[var(--soft)] text-[10.5px] font-semibold text-[var(--fg-read)]">
                  {initialsFromLabel(person.displayName)}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-medium text-[var(--fg)]">
                    {person.displayName}
                  </div>
                  <div className="truncate text-[11px] text-[var(--muted)]">
                    {person.jobTitle ?? person.email ?? ""}
                  </div>
                </div>
                {picked ? <Check className="size-4 text-[var(--accent)]" /> : null}
              </button>
            );
          })}
        </div>

        {selected.length > 1 ? (
          <input
            type="text"
            value={topic}
            onChange={(event) => setTopic(event.target.value)}
            placeholder="Optional group name"
            className="mb-2.5 w-full rounded-md border border-[var(--hairline-strong)] bg-[var(--faint)] px-3 py-1.5 text-[13px] text-[var(--fg)] outline-none focus:border-[var(--accent)]"
          />
        ) : null}

        <input
          type="text"
          value={initialMessage}
          onChange={(event) => setInitialMessage(event.target.value)}
          placeholder="Optional opening message..."
          className="mb-3 w-full rounded-md border border-[var(--hairline-strong)] bg-[var(--faint)] px-3 py-1.5 text-[13px] text-[var(--fg)] outline-none focus:border-[var(--accent)]"
        />

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md px-3 py-1.5 text-[13px] text-[var(--muted)] hover:bg-[var(--soft)]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={selected.length === 0 || submitting}
            className="rounded-md bg-[var(--accent)] px-3.5 py-1.5 text-[13px] font-medium text-white disabled:opacity-50"
          >
            Start chat
          </button>
        </div>
      </form>
    </div>
  );
}

interface SnoozeModalProps {
  readonly open: boolean;
  readonly currentlySnoozed: boolean;
  readonly onClose: () => void;
  readonly onSelectUntil: (until: string | null) => void;
}

export function SnoozeModal({ open, currentlySnoozed, onClose, onSelectUntil }: SnoozeModalProps) {
  if (!open) return null;

  const pickOption = (kind: "later" | "tomorrow" | "nextWeek") => {
    const now = Date.now();
    if (kind === "later") {
      onSelectUntil(new Date(now + 3 * 3600_000).toISOString());
    } else if (kind === "tomorrow") {
      const tomorrow = new Date(now + 24 * 3600_000);
      tomorrow.setHours(9, 0, 0, 0);
      onSelectUntil(tomorrow.toISOString());
    } else {
      const nextWeek = new Date(now + 7 * 24 * 3600_000);
      nextWeek.setHours(9, 0, 0, 0);
      onSelectUntil(nextWeek.toISOString());
    }
    onClose();
  };

  const options = [
    { label: "Later today (+3 hours)", kind: "later" as const },
    { label: "Tomorrow at 9:00 AM", kind: "tomorrow" as const },
    { label: "Next week", kind: "nextWeek" as const },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Snooze conversation"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-start justify-center bg-[var(--scrim)] px-4 pt-28"
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-xs rounded-xl border border-[var(--popover-border)] bg-[var(--popover)] p-3 shadow-[var(--shadow-popover)]"
      >
        <div className="mb-2 px-2 text-[13.5px] font-semibold text-[var(--fg)]">
          Snooze conversation
        </div>
        <div className="space-y-1">
          {options.map((opt) => (
            <button
              key={opt.label}
              type="button"
              onClick={() => pickOption(opt.kind)}
              className="w-full rounded-md px-2.5 py-2 text-left text-[13px] text-[var(--fg)] hover:bg-[var(--soft)]"
            >
              {opt.label}
            </button>
          ))}
          {currentlySnoozed ? (
            <button
              type="button"
              onClick={() => {
                onSelectUntil(null);
                onClose();
              }}
              className="w-full rounded-md px-2.5 py-2 text-left text-[13px] text-[var(--danger)] hover:bg-[var(--soft)]"
            >
              Clear snooze
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

interface ShortcutsModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

const SHORTCUT_ROWS: ReadonlyArray<readonly [string, string]> = [
  ["Cmd+K / Ctrl+K", "Open command palette"],
  ["j / k", "Next / previous conversation"],
  ["/", "Open global FTS5 search"],
  ["c", "Start new chat"],
  ["u", "Toggle read / unread"],
  ["f", "Toggle favorite"],
  ["s", "Save / unsave conversation"],
  ["h", "Snooze conversation"],
  ["r", "Quote-reply to latest message"],
  ["Esc", "Close drawer or modal"],
];

export function ShortcutsModal({ open, onClose }: ShortcutsModalProps) {
  if (!open) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard shortcuts"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-start justify-center bg-[var(--scrim)] px-4 pt-20"
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-md rounded-xl border border-[var(--popover-border)] bg-[var(--popover)] p-4 shadow-[var(--shadow-popover)]"
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-[15px] font-semibold text-[var(--fg)]">Keyboard shortcuts</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded p-1 text-[var(--icon)] hover:bg-[var(--soft)]"
          >
            <X className="size-4" />
          </button>
        </div>
        <div className="divide-y divide-[var(--hairline)]">
          {SHORTCUT_ROWS.map(([keys, desc]) => (
            <div key={keys} className="flex items-center justify-between py-2 text-[13px]">
              <span className="text-[var(--fg-body)]">{desc}</span>
              <kbd className="rounded bg-[var(--soft)] px-2 py-0.5 font-mono text-[11.5px] text-[var(--fg)]">
                {keys}
              </kbd>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
