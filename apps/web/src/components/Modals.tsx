import { CheckIcon, SearchIcon, XIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import type { Conversation, Message, UserProfile } from "@teamdust/contracts";

import { useNowMillis } from "../lib/useNow.ts";
import { SenderAvatar, SpaceAvatar } from "./SenderAvatar.tsx";
import { Button } from "./ui/button.tsx";
import { Dialog } from "./ui/dialog.tsx";
import { ICON, MARKER_ICON } from "./ui/icons.tsx";

const FIELD =
  "h-icon-button w-full min-w-0 select-text rounded-button border border-hairline-strong bg-field px-3 text-ui text-fg outline-none transition-colors duration-120 focus:border-muted";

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
      setCreateError("Couldn’t start the chat. Check the connection and try again.");
      return;
    }
    onClose();
  };

  return (
    <Dialog
      label="New chat"
      onClose={onClose}
      placement="top"
      className="max-h-[min(36rem,calc(100vh-128px))] w-[min(480px,calc(100vw-32px))]"
    >
      <form onSubmit={(event) => void handleSubmit(event)} className="flex min-h-0 flex-1 flex-col">
        <div className="flex min-h-field shrink-0 flex-wrap items-center gap-1.5 border-b border-panel-divider px-5 py-2.5">
          {selected.length === 0 ? (
            <SearchIcon {...ICON} className="mr-1.5 shrink-0 text-icon" aria-hidden="true" />
          ) : null}
          {selected.map((person) => (
            <button
              key={person.mri}
              type="button"
              aria-label={`Remove ${person.displayName}`}
              onClick={() => toggleMember(person)}
              className="inline-flex h-chip shrink-0 items-center gap-1.5 rounded-full bg-chip pr-2 pl-1 text-label text-fg transition-[scale] duration-120 ease-(--ease-out-quick) active:[scale:var(--motion-press-scale)]"
            >
              <SenderAvatar label={person.displayName} seed={person.mri} size={20} />
              {person.displayName}
              <XIcon {...MARKER_ICON} className="text-secondary" aria-hidden="true" />
            </button>
          ))}
          <input
            type="text"
            autoFocus
            autoComplete="off"
            spellCheck={false}
            value={query}
            aria-label="Search people by name or email"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              const lastPicked = selected[selected.length - 1];
              if (event.key === "Backspace" && query.length === 0 && lastPicked !== undefined) {
                toggleMember(lastPicked);
              }
            }}
            placeholder={selected.length === 0 ? "Search people by name or email" : "Add someone"}
            className="h-7 min-w-32 flex-1 bg-transparent text-ui text-fg outline-none select-text"
          />
        </div>

        <ul
          aria-label="People"
          className="min-h-24 flex-1 overflow-y-auto overscroll-contain p-1.5"
        >
          {results.length === 0 ? (
            <li className="flex h-option items-center px-3.5 text-ui text-secondary">
              No one matches “{query.trim()}”.
            </li>
          ) : (
            results.map((person) => {
              const picked = selected.some((p) => p.mri === person.mri);
              const detail = person.jobTitle ?? person.email ?? "";
              return (
                <li key={person.mri}>
                  <button
                    type="button"
                    aria-pressed={picked}
                    onClick={() => toggleMember(person)}
                    className={`flex h-12 w-full items-center gap-3 rounded-row px-3.5 text-left focus-inset ${
                      picked ? "bg-popover-chosen" : "hover:bg-popover-chosen"
                    }`}
                  >
                    <SenderAvatar label={person.displayName} seed={person.mri} size={28} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-ui text-fg">{person.displayName}</div>
                      {detail.length > 0 ? (
                        <div className="truncate text-meta text-secondary">{detail}</div>
                      ) : null}
                    </div>
                    {picked ? (
                      <CheckIcon {...ICON} className="shrink-0 text-fg" aria-hidden="true" />
                    ) : null}
                  </button>
                </li>
              );
            })
          )}
        </ul>

        <div className="flex shrink-0 flex-col gap-2 border-t border-panel-divider px-5 pt-3.5 pb-4">
          {selected.length > 1 ? (
            <input
              type="text"
              autoComplete="off"
              value={topic}
              aria-label="Group name, optional"
              onChange={(event) => setTopic(event.target.value)}
              placeholder="Group name (optional)"
              className={FIELD}
            />
          ) : null}
          <input
            type="text"
            autoComplete="off"
            value={initialMessage}
            aria-label="First message, optional"
            onChange={(event) => setInitialMessage(event.target.value)}
            placeholder="First message (optional)"
            className={FIELD}
          />
          <div className="flex items-center gap-2 pt-1.5">
            {createError !== null ? (
              <p role="alert" className="min-w-0 flex-1 text-label text-danger">
                {createError}
              </p>
            ) : (
              <span className="flex-1" />
            )}
            <Button tone="plain" onClick={onClose}>
              Cancel
            </Button>
            <Button tone="main" type="submit" disabled={selected.length === 0 || submitting}>
              {selected.length > 1 ? "Start group chat" : "Start chat"}
            </Button>
          </div>
        </div>
      </form>
    </Dialog>
  );
}

interface SnoozeModalProps {
  readonly open: boolean;
  readonly currentlySnoozed: boolean;
  readonly onClose: () => void;
  readonly onSelectUntil: (until: string | null) => void;
}

const SNOOZE_CLOCK_FMT = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });
const SNOOZE_DAY_FMT = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
});
const MORNING_HOUR = 8;

function morningAfter(nowMillis: number, daysAhead: number): number {
  const target = new Date(nowMillis);
  target.setDate(target.getDate() + daysAhead);
  target.setHours(MORNING_HOUR, 0, 0, 0);
  return target.getTime();
}

function daysUntilNextMonday(nowMillis: number): number {
  const weekday = new Date(nowMillis).getDay();
  const days = (8 - weekday) % 7;
  return days <= 1 ? days + 7 : days;
}

export function SnoozeModal({ open, currentlySnoozed, onClose, onSelectUntil }: SnoozeModalProps) {
  const nowMillis = useNowMillis();
  if (!open) return null;

  const options: ReadonlyArray<{
    readonly label: string;
    readonly untilMillis: number;
    readonly format: Intl.DateTimeFormat;
  }> = [
    { label: "In 1 hour", untilMillis: nowMillis + 60 * 60_000, format: SNOOZE_CLOCK_FMT },
    { label: "In 3 hours", untilMillis: nowMillis + 180 * 60_000, format: SNOOZE_CLOCK_FMT },
    { label: "Tomorrow", untilMillis: morningAfter(nowMillis, 1), format: SNOOZE_DAY_FMT },
    {
      label: "Next week",
      untilMillis: morningAfter(nowMillis, daysUntilNextMonday(nowMillis)),
      format: SNOOZE_DAY_FMT,
    },
  ];

  const choose = (until: string | null) => {
    onSelectUntil(until);
    onClose();
  };

  return (
    <Dialog label="Snooze" onClose={onClose} className="w-[min(320px,calc(100vw-32px))] p-1.5">
      <h2 className="px-3.5 pt-2.5 pb-2 text-heading text-fg">Snooze until</h2>
      {options.map((option, index) => (
        <button
          key={option.label}
          type="button"
          data-autofocus={index === 0 ? "" : undefined}
          onClick={() => choose(new Date(option.untilMillis).toISOString())}
          className="flex h-option w-full items-center justify-between gap-3 rounded-row px-3.5 text-left text-ui text-fg focus-inset hover:bg-popover-chosen focus-visible:bg-popover-chosen"
        >
          <span>{option.label}</span>
          <span className="text-label text-secondary tabular">
            {option.format.format(option.untilMillis)}
          </span>
        </button>
      ))}
      {currentlySnoozed ? (
        <>
          <div className="mx-3.5 my-1.5 border-t border-panel-divider" />
          <button
            type="button"
            onClick={() => choose(null)}
            className="flex h-option w-full items-center rounded-row px-3.5 text-left text-ui text-fg focus-inset hover:bg-popover-chosen focus-visible:bg-popover-chosen"
          >
            Unsnooze
          </button>
        </>
      ) : null}
    </Dialog>
  );
}

interface ShortcutsModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

const SHORTCUT_GROUPS: ReadonlyArray<{
  readonly title: string;
  readonly items: ReadonlyArray<{
    readonly keys: ReadonlyArray<string>;
    readonly action: string;
  }>;
}> = [
  {
    title: "Anywhere",
    items: [
      { keys: ["⌘", "K"], action: "Open the command palette" },
      { keys: ["⌘", "\\"], action: "Show or hide the sidebar" },
      { keys: ["/"], action: "Search chats and messages" },
      { keys: ["C"], action: "Start a new chat" },
      { keys: ["Esc"], action: "Close what is open" },
    ],
  },
  {
    title: "Chats",
    items: [
      { keys: ["J"], action: "Next chat" },
      { keys: ["K"], action: "Previous chat" },
      { keys: ["U"], action: "Mark read or unread" },
      { keys: ["Shift", "Esc"], action: "Mark conversation read" },
      { keys: ["⌘", "F"], action: "Find in open chat" },
      { keys: ["F"], action: "Favorite" },
      { keys: ["M"], action: "Mute or unmute" },
      { keys: ["S"], action: "Save" },
      { keys: ["H"], action: "Snooze" },
      { keys: ["R"], action: "Quote the latest message in a reply" },
    ],
  },
  {
    title: "Activity",
    items: [
      { keys: ["J"], action: "Next activity item" },
      { keys: ["K"], action: "Previous activity item" },
      { keys: ["Enter"], action: "Jump to message or thread" },
      { keys: ["E"], action: "Mark activity item read" },
      { keys: ["Shift", "E"], action: "Mark all activity read" },
      { keys: ["R"], action: "Reply inline" },
    ],
  },
  {
    title: "Writing",
    items: [
      { keys: ["Enter"], action: "Send" },
      { keys: ["Shift", "Enter"], action: "New line" },
      { keys: ["↑"], action: "Edit your latest message" },
    ],
  },
  {
    title: "Calls",
    items: [
      { keys: ["M"], action: "Mute or unmute" },
      { keys: ["Space"], action: "Hold for push-to-talk while muted" },
      { keys: ["V"], action: "Turn camera on or off" },
      { keys: ["S"], action: "Share or stop sharing screen" },
    ],
  },
];

export function ShortcutsModal({ open, onClose }: ShortcutsModalProps) {
  if (!open) return null;

  return (
    <Dialog
      label="Keyboard shortcuts"
      onClose={onClose}
      className="max-h-[calc(100vh-64px)] w-[min(400px,calc(100vw-32px))]"
    >
      <h2 className="shrink-0 border-b border-panel-divider px-5 pt-4 pb-3 text-heading text-fg">
        Keyboard shortcuts
      </h2>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">
        {SHORTCUT_GROUPS.map((group) => (
          <section key={group.title} aria-label={group.title}>
            <h3 className="pt-4 pb-1 text-meta font-normal text-muted">{group.title}</h3>
            <dl>
              {group.items.map((item) => (
                <div key={item.action} className="flex h-8 items-center justify-between gap-4">
                  <dt className="text-ui text-fg-body">{item.action}</dt>
                  <dd className="flex shrink-0 items-center gap-1">
                    {item.keys.map((key) => (
                      <kbd
                        key={key}
                        className="flex h-[22px] min-w-[22px] items-center justify-center rounded-clip bg-soft px-1.5 font-sans text-meta font-medium text-fg-read ring-1 ring-hairline-strong ring-inset"
                      >
                        {key}
                      </kbd>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>
  );
}

interface ForwardMessageModalProps {
  readonly message: Message | null;
  readonly conversations: ReadonlyArray<Conversation>;
  readonly onClose: () => void;
  readonly onForward: (payload: {
    readonly targetConversationId: string;
    readonly comment?: string | undefined;
  }) => Promise<boolean>;
}

export function ForwardMessageModal({
  message,
  conversations,
  onClose,
  onForward,
}: ForwardMessageModalProps) {
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [forwardError, setForwardError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q.length === 0) return conversations;
    return conversations.filter(
      (conv) =>
        conv.title.toLowerCase().includes(q) || (conv.teamName?.toLowerCase().includes(q) ?? false),
    );
  }, [conversations, query]);

  if (message === null) return null;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (selectedId === null || submitting) return;
    setSubmitting(true);
    setForwardError(null);
    const ok = await onForward({
      targetConversationId: selectedId,
      comment: comment.trim() || undefined,
    });
    setSubmitting(false);
    if (!ok) {
      setForwardError("Couldn’t forward that message. Try again.");
      return;
    }
    setQuery("");
    setSelectedId(null);
    setComment("");
    onClose();
  };

  return (
    <Dialog
      label="Forward message"
      onClose={onClose}
      className="max-h-[calc(100vh-64px)] w-[min(440px,calc(100vw-32px))]"
    >
      <form onSubmit={(event) => void handleSubmit(event)} className="flex min-h-0 flex-col">
        <div className="shrink-0 border-b border-panel-divider px-5 pt-4 pb-3">
          <h2 className="text-heading text-fg">Forward message</h2>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
          <div className="border-l border-hairline-strong pl-3 text-label">
            <div className="font-medium text-fg">{message.fromDisplayName}</div>
            <p className="mt-0.5 line-clamp-2 text-secondary">
              {message.subject
                ? `${message.subject} · ${message.plainText}`
                : message.plainText ||
                  message.cards[0]?.title ||
                  message.attachments[0]?.name ||
                  "Forwarded message"}
            </p>
          </div>

          {forwardError !== null ? (
            <p role="alert" className="text-label text-danger">
              {forwardError}
            </p>
          ) : null}

          <div className="relative flex items-center">
            <SearchIcon
              {...ICON}
              aria-hidden="true"
              className="pointer-events-none absolute left-3 text-icon"
            />
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search chat or channel"
              aria-label="Search chat or channel"
              className={`${FIELD} pl-9`}
            />
          </div>

          <div className="max-h-48 space-y-0.5 overflow-y-auto">
            {filtered.map((conv) => {
              const picked = selectedId === conv.id;
              return (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => setSelectedId(conv.id)}
                  className={`flex w-full items-center gap-2.5 rounded-row px-2.5 py-2 text-left focus-inset transition-colors duration-120 ${
                    picked ? "bg-popover-chosen" : "hover:bg-faint"
                  }`}
                >
                  {conv.kind === "dm" ? (
                    <SenderAvatar label={conv.title} seed={conv.otherMri ?? conv.id} size={28} />
                  ) : (
                    <SpaceAvatar kind={conv.kind} size={28} />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-ui font-medium text-fg">
                      {conv.teamName ? `${conv.teamName} / ${conv.title}` : conv.title}
                    </div>
                    <div className="truncate text-meta text-secondary">
                      {conv.kind === "channel" ? "Channel" : `${conv.memberCount} members`}
                    </div>
                  </div>
                  {picked ? (
                    <CheckIcon {...ICON} className="shrink-0 text-fg" aria-hidden="true" />
                  ) : null}
                </button>
              );
            })}
          </div>

          <input
            type="text"
            value={comment}
            onChange={(event) => setComment(event.target.value)}
            placeholder="Add a note (optional)"
            aria-label="Add a note"
            className={FIELD}
          />
        </div>

        <div className="flex shrink-0 justify-end gap-2 border-t border-panel-divider px-5 py-3">
          <Button tone="plain" onClick={onClose}>
            Cancel
          </Button>
          <Button tone="main" type="submit" disabled={selectedId === null || submitting}>
            Forward
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
