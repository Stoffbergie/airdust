import type { UserProfile } from "@teamdust/contracts";
import { CheckIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { SenderAvatar } from "./SenderAvatar.tsx";
import { Button } from "./ui/button.tsx";
import { IconButton } from "./ui/icon-button.tsx";
import { ICON } from "./ui/icons.tsx";

interface NewChatModalProps {
  readonly onClose: () => void;
  readonly onSearchPeople: (query: string) => Promise<ReadonlyArray<UserProfile>>;
  readonly onCreateChat: (payload: {
    readonly memberMris: ReadonlyArray<string>;
    readonly topic?: string | undefined;
    readonly initialMessage?: string | undefined;
  }) => Promise<boolean>;
}

export function NewChatModal({ onClose, onSearchPeople, onCreateChat }: NewChatModalProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ReadonlyArray<UserProfile>>([]);
  const [selected, setSelected] = useState<ReadonlyArray<UserProfile>>([]);
  const [topic, setTopic] = useState("");
  const [initialMessage, setInitialMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const trimmed = query.trim() || "a";
    void onSearchPeople(trimmed).then((list) => {
      if (!cancelled) setResults(list);
    });
    return () => {
      cancelled = true;
    };
  }, [onSearchPeople, query]);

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
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="New chat"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-scrim"
    >
      <form
        onClick={(event) => event.stopPropagation()}
        onSubmit={(event) => void handleSubmit(event)}
        className="app-no-drag fixed inset-x-0 top-composer-top z-50 mx-auto flex w-[min(480px,calc(100vw-32px))] flex-col overflow-clip rounded-composer border border-composer-border bg-composer p-5 text-fg shadow-composer outline-none"
      >
        <div className="mb-3.5 flex items-center justify-between">
          <h2 className="text-ui font-semibold text-fg">New chat</h2>
          <IconButton label="Close" size="header" onClick={onClose}>
            <XIcon {...ICON} />
          </IconButton>
        </div>

        {createError !== null ? (
          <div className="mb-3 rounded-row bg-soft px-3 py-2 text-label text-danger">
            {createError}
          </div>
        ) : null}

        <input
          type="text"
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search people by name or email"
          className="mb-3 w-full select-text rounded-button border border-composer-border bg-ground px-3 py-2 text-ui text-fg outline-none placeholder:text-secondary focus:border-hairline-strong"
        />

        {selected.length > 0 ? (
          <div className="mb-3 flex flex-wrap gap-1.5">
            {selected.map((person) => (
              <button
                key={person.mri}
                type="button"
                onClick={() => toggleMember(person)}
                className="inline-flex h-chip items-center gap-1.5 rounded-full bg-popover-chosen px-3 text-label text-fg ring-1 ring-inset ring-pill-border"
              >
                {person.displayName}
                <XIcon size={12} strokeWidth={2.2} className="text-secondary" />
              </button>
            ))}
          </div>
        ) : null}

        <div className="mb-3 max-h-48 space-y-0.5 overflow-y-auto">
          {results.map((person) => {
            const picked = selected.some((p) => p.mri === person.mri);
            return (
              <button
                key={person.mri}
                type="button"
                onClick={() => toggleMember(person)}
                className={`flex w-full items-center gap-2.5 rounded-row px-2.5 py-2 text-left transition-colors ${
                  picked ? "bg-popover-chosen" : "hover:bg-faint"
                }`}
              >
                <SenderAvatar label={person.displayName} seed={person.mri} size={28} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-row font-medium text-fg">{person.displayName}</div>
                  <div className="truncate text-row-meta text-secondary">
                    {person.jobTitle ?? person.email ?? ""}
                  </div>
                </div>
                {picked ? <CheckIcon {...ICON} className="shrink-0 text-fg" /> : null}
              </button>
            );
          })}
        </div>

        {selected.length > 1 ? (
          <input
            type="text"
            value={topic}
            onChange={(event) => setTopic(event.target.value)}
            placeholder="Group name (optional)"
            className="mb-2.5 w-full select-text rounded-button border border-composer-border bg-ground px-3 py-2 text-ui text-fg outline-none placeholder:text-secondary focus:border-hairline-strong"
          />
        ) : null}

        <input
          type="text"
          value={initialMessage}
          onChange={(event) => setInitialMessage(event.target.value)}
          placeholder="First message (optional)"
          className="mb-4 w-full select-text rounded-button border border-composer-border bg-ground px-3 py-2 text-ui text-fg outline-none placeholder:text-secondary focus:border-hairline-strong"
        />

        <div className="flex justify-end gap-2">
          <Button tone="plain" onClick={onClose}>
            Cancel
          </Button>
          <Button tone="main" type="submit" disabled={selected.length === 0 || submitting}>
            Start chat
          </Button>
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

  const chooseOffset = (minutes: number) => {
    const target = new Date(Date.now() + minutes * 60_000).toISOString();
    onSelectUntil(target);
    onClose();
  };

  const options: ReadonlyArray<{ readonly label: string; readonly minutes: number }> = [
    { label: "In 1 hour", minutes: 60 },
    { label: "In 3 hours", minutes: 180 },
    { label: "Tomorrow morning", minutes: 24 * 60 },
    { label: "Next week", minutes: 7 * 24 * 60 },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Snooze conversation"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-scrim"
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className="app-no-drag fixed inset-0 z-50 m-auto flex h-fit w-[min(360px,calc(100vw-32px))] flex-col rounded-composer border border-composer-border bg-composer p-5 text-fg shadow-composer outline-none"
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-ui font-semibold text-fg">Snooze until</h2>
          <IconButton label="Close" size="header" onClick={onClose}>
            <XIcon {...ICON} />
          </IconButton>
        </div>

        <div className="space-y-0.5">
          {options.map((opt) => (
            <button
              key={opt.label}
              type="button"
              onClick={() => chooseOffset(opt.minutes)}
              className="flex h-option w-full items-center rounded-row px-3.5 text-left text-ui text-fg hover:bg-popover-chosen"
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
              className="flex h-option w-full items-center rounded-row px-3.5 text-left text-ui text-danger hover:bg-popover-chosen"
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

const SHORTCUTS: ReadonlyArray<{ readonly keys: string; readonly desc: string }> = [
  { keys: "⌘K / Ctrl+K", desc: "Open command palette" },
  { keys: "⌘\\ / Ctrl+\\", desc: "Toggle sidebar" },
  { keys: "/", desc: "Search conversations & messages" },
  { keys: "c", desc: "Start a new chat" },
  { keys: "j / k", desc: "Next / previous conversation" },
  { keys: "u", desc: "Toggle read / unread" },
  { keys: "f", desc: "Toggle favorite" },
  { keys: "s", desc: "Toggle saved" },
  { keys: "h", desc: "Snooze conversation" },
  { keys: "r", desc: "Quote-reply latest message" },
  { keys: "Esc", desc: "Close palette, search, or thread" },
];

export function ShortcutsModal({ open, onClose }: ShortcutsModalProps) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard shortcuts"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-scrim"
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className="app-no-drag fixed inset-0 z-50 m-auto flex h-fit w-[min(420px,calc(100vw-32px))] flex-col rounded-composer border border-composer-border bg-composer p-5 text-fg shadow-composer outline-none"
      >
        <div className="mb-3.5 flex items-center justify-between">
          <h2 className="text-ui font-semibold text-fg">Keyboard shortcuts</h2>
          <IconButton label="Close" size="header" onClick={onClose}>
            <XIcon {...ICON} />
          </IconButton>
        </div>

        <div className="space-y-1.5">
          {SHORTCUTS.map((item) => (
            <div
              key={item.keys}
              className="flex items-center justify-between rounded-row px-2.5 py-1.5 text-label"
            >
              <span className="text-fg-body">{item.desc}</span>
              <kbd className="rounded-clip border border-pill-border bg-soft px-2 py-0.5 font-mono text-row-meta text-fg">
                {item.keys}
              </kbd>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
