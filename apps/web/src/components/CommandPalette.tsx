import type {
  Conversation,
  CreatedLocalConnection,
  LocalConnection,
  ThemeMode,
  ThemeState,
} from "@teamdust/contracts";
import { CheckIcon, CopyIcon, SearchIcon, Trash2Icon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import type { Place } from "./NavRail.tsx";
import { Button } from "./ui/button.tsx";
import { IconButton } from "./ui/icon-button.tsx";
import { ICON } from "./ui/icons.tsx";

export interface PaletteAction {
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
  readonly group: string;
  readonly keywords?: string;
  readonly run: () => void;
}

interface CommandPaletteProps {
  readonly onClose: () => void;
  readonly conversations: ReadonlyArray<Conversation>;
  readonly themeState: ThemeState | null;
  readonly localConnections: ReadonlyArray<LocalConnection>;
  readonly actions: ReadonlyArray<PaletteAction>;
  readonly onSelectPlace: (place: Exclude<Place, "channel">) => void;
  readonly onSelectConversation: (conversationId: string) => void;
  readonly onSelectTheme: (themeId: string) => void;
  readonly onSetAppearance: (appearance: ThemeMode) => void;
  readonly onCreateConnection: (name: string) => Promise<CreatedLocalConnection | null>;
  readonly onRevokeConnection: (id: string) => Promise<void>;
  readonly onOpenShortcuts: () => void;
}

type PaletteView = "root" | "themes" | "connections";

export function CommandPalette({
  onClose,
  conversations,
  themeState,
  localConnections,
  actions,
  onSelectPlace,
  onSelectConversation,
  onSelectTheme,
  onSetAppearance,
  onCreateConnection,
  onRevokeConnection,
  onOpenShortcuts,
}: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const [view, setView] = useState<PaletteView>("root");
  const [newConnName, setNewConnName] = useState("");
  const [createdToken, setCreatedToken] = useState<CreatedLocalConnection | null>(null);
  const [copied, setCopied] = useState(false);
  const listboxRef = useRef<HTMLDivElement>(null);
  const keyboardNavRef = useRef(false);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const baseActions: Array<PaletteAction> = [
      ...actions,
      {
        id: "open-themes",
        label: "Themes & appearance",
        detail: themeState?.choice.appearance ?? "system",
        group: "Preferences",
        keywords: "dark light theme color grove ocean ember iris",
        run: () => setView("themes"),
      },
      {
        id: "open-connections",
        label: "Connect an agent",
        detail: "CLI & MCP",
        group: "Preferences",
        keywords: "cli mcp token agent api",
        run: () => setView("connections"),
      },
      {
        id: "open-shortcuts",
        label: "Keyboard shortcuts",
        group: "Help",
        keywords: "keys hotkeys reference",
        run: () => {
          onClose();
          onOpenShortcuts();
        },
      },
      {
        id: "go-chats",
        label: "Chats",
        group: "Go to",
        run: () => {
          onSelectPlace("chats");
          onClose();
        },
      },
      {
        id: "go-unread",
        label: "Unread",
        group: "Go to",
        run: () => {
          onSelectPlace("unread");
          onClose();
        },
      },
      {
        id: "go-activity",
        label: "Activity",
        group: "Go to",
        run: () => {
          onSelectPlace("activity");
          onClose();
        },
      },
      {
        id: "go-calendar",
        label: "Calendar",
        group: "Go to",
        run: () => {
          onSelectPlace("calendar");
          onClose();
        },
      },
    ];

    const matchingActions =
      q.length === 0
        ? baseActions
        : baseActions.filter(
            (item) =>
              item.label.toLowerCase().includes(q) ||
              item.group.toLowerCase().includes(q) ||
              (item.detail?.toLowerCase().includes(q) ?? false) ||
              (item.keywords?.toLowerCase().includes(q) ?? false),
          );

    const matchingConversations = conversations
      .map((conv): PaletteAction => ({
        id: `conv:${conv.id}`,
        label: conv.teamName ? `${conv.teamName} / #${conv.title}` : conv.title,
        group: conv.kind === "channel" ? "Channels" : "Conversations",
        keywords: conv.lastMessageText,
        run: () => {
          onSelectConversation(conv.id);
          onClose();
        },
      }))
      .filter(
        (item) =>
          q.length === 0 ||
          item.label.toLowerCase().includes(q) ||
          item.group.toLowerCase().includes(q) ||
          (item.keywords?.toLowerCase().includes(q) ?? false),
      )
      .slice(0, 30);

    return [...matchingActions, ...matchingConversations];
  }, [
    actions,
    conversations,
    onClose,
    onOpenShortcuts,
    onSelectConversation,
    onSelectPlace,
    query,
    themeState,
  ]);

  const activeIndex = Math.min(highlight, Math.max(0, items.length - 1));
  const activeItemId = items[activeIndex]?.id ?? null;

  useEffect(() => {
    if (view !== "root" || activeItemId === null || !keyboardNavRef.current) return;
    keyboardNavRef.current = false;
    if (activeIndex === 0 && listboxRef.current !== null) {
      listboxRef.current.scrollTop = 0;
      return;
    }
    listboxRef.current
      ?.querySelector<HTMLElement>(`[data-palette-item="${CSS.escape(activeItemId)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, activeItemId, view]);

  const handleCreateToken = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = newConnName.trim();
    if (trimmed.length === 0) return;
    const created = await onCreateConnection(trimmed);
    if (created !== null) {
      setCreatedToken(created);
      setNewConnName("");
    }
  };

  const copyToken = async (token: string) => {
    await navigator.clipboard.writeText(token).catch(() => {});
    setCopied(true);
  };

  let content: React.ReactNode;
  if (view === "root") {
    content = (
      <div className="flex min-h-0 flex-col">
        <div className="flex h-field shrink-0 items-center gap-3 border-b border-composer-divider px-5">
          <SearchIcon {...ICON} className="shrink-0 text-icon" aria-hidden="true" />
          <input
            type="text"
            autoFocus
            value={query}
            aria-label="Find a command, chat, or channel"
            placeholder="Find a command, chat, or channel"
            onChange={(event) => {
              keyboardNavRef.current = true;
              setQuery(event.target.value);
              setHighlight(0);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                onClose();
              } else if (event.key === "ArrowDown") {
                event.preventDefault();
                keyboardNavRef.current = true;
                setHighlight((prev) => Math.min(items.length - 1, prev + 1));
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                keyboardNavRef.current = true;
                setHighlight((prev) => Math.max(0, prev - 1));
              } else if (event.key === "Enter" && items[activeIndex]) {
                event.preventDefault();
                items[activeIndex].run();
              }
            }}
            className="h-full min-w-0 flex-1 select-text bg-transparent text-ui text-fg outline-none placeholder:text-secondary"
          />
        </div>

        <div
          ref={listboxRef}
          role="listbox"
          className="min-h-0 flex-1 scroll-pb-6 overflow-y-auto overscroll-contain p-1.5"
        >
          {items.length === 0 ? (
            <p className="flex h-option items-center px-4 text-secondary">
              Nothing matches “{query.trim()}”.
            </p>
          ) : (
            items.map((item, index) => {
              const previous = items[index - 1];
              const showSection = previous === undefined || previous.group !== item.group;
              return (
                <div key={item.id}>
                  {showSection ? (
                    <div
                      className={`px-4 pb-1 text-label text-secondary ${
                        index === 0 ? "pt-2" : "pt-3.5"
                      }`}
                    >
                      {item.group}
                    </div>
                  ) : null}
                  <button
                    type="button"
                    role="option"
                    aria-selected={index === activeIndex}
                    data-palette-item={item.id}
                    onPointerMove={() => {
                      keyboardNavRef.current = false;
                      if (index !== activeIndex) setHighlight(index);
                    }}
                    onClick={item.run}
                    className={`flex h-option w-full items-center gap-2 rounded-row px-4 text-left text-ui ${
                      index === activeIndex ? "bg-popover-chosen" : ""
                    }`}
                  >
                    <span className="min-w-0 flex-1 truncate text-fg">{item.label}</span>
                    {item.detail ? (
                      <span className="max-w-[45%] shrink-0 truncate text-icon">{item.detail}</span>
                    ) : null}
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    );
  } else if (view === "themes") {
    content = (
      <div className="p-5">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-ui font-semibold text-fg">Themes & appearance</h2>
          <Button
            tone="plain"
            onClick={() => setView("root")}
            className="h-header-button px-2.5 text-label"
          >
            Back
          </Button>
        </div>

        <div className="mb-5 flex gap-1.5">
          {(["system", "light", "dark"] as const).map((mode) => {
            const active = themeState?.choice.appearance === mode;
            return (
              <button
                key={mode}
                type="button"
                aria-pressed={active}
                onClick={() => onSetAppearance(mode)}
                className={`flex h-chip flex-1 items-center justify-center rounded-full px-3 text-label capitalize transition-[scale,background-color,color] duration-120 ease-(--ease-out-quick) active:[scale:var(--motion-press-scale)] ${
                  active
                    ? "bg-popover-chosen font-medium text-fg ring-1 ring-inset ring-pill-border"
                    : "bg-soft text-fg-read hover:text-fg"
                }`}
              >
                {mode}
              </button>
            );
          })}
        </div>

        <div className="space-y-0.5">
          {(themeState?.themes ?? []).map((theme) => {
            const active =
              themeState?.choice.dark === theme.id || themeState?.choice.light === theme.id;
            return (
              <button
                key={theme.id}
                type="button"
                onClick={() => onSelectTheme(theme.id)}
                className={`flex h-option w-full items-center justify-between rounded-row px-3.5 text-left text-ui ${
                  active ? "bg-popover-chosen font-medium text-fg" : "text-fg-read hover:bg-faint"
                }`}
              >
                <span>{theme.file.name}</span>
                {active ? <CheckIcon {...ICON} className="text-fg" /> : null}
              </button>
            );
          })}
        </div>
      </div>
    );
  } else {
    content = (
      <div className="p-5">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-ui font-semibold text-fg">Agent connections (CLI & MCP)</h2>
          <Button
            tone="plain"
            onClick={() => setView("root")}
            className="h-header-button px-2.5 text-label"
          >
            Back
          </Button>
        </div>

        <form onSubmit={(event) => void handleCreateToken(event)} className="mb-4 flex gap-2">
          <input
            type="text"
            autoFocus
            value={newConnName}
            onChange={(event) => setNewConnName(event.target.value)}
            placeholder="Name the agent, like Claude Code"
            className="min-w-0 flex-1 select-text rounded-button border border-composer-border bg-ground px-3 py-1.5 text-ui text-fg outline-none placeholder:text-secondary focus:border-hairline-strong"
          />
          <Button tone="main" type="submit" className="h-auto px-3.5 text-label">
            Create
          </Button>
        </form>

        {createdToken !== null ? (
          <div className="mb-4 rounded-row bg-soft p-3.5 text-label">
            <div className="font-medium text-fg">
              Token created for {createdToken.connection.name} (shown once)
            </div>
            <div className="mt-2 flex items-center gap-2">
              <code className="min-w-0 flex-1 select-all truncate rounded-button bg-ground px-2.5 py-1.5 font-mono text-code text-fg">
                {createdToken.token}
              </code>
              <Button
                tone="soft"
                onClick={() => void copyToken(createdToken.token)}
                className="h-header-button px-3 text-label"
              >
                <CopyIcon size={13} strokeWidth={2.2} />
                {copied ? "Copied" : "Copy"}
              </Button>
            </div>
          </div>
        ) : null}

        <div className="max-h-60 space-y-1 overflow-y-auto">
          {localConnections.length === 0 ? (
            <p className="py-4 text-label text-secondary">
              No local tokens yet. Create one above or run `teamdust init` in your terminal.
            </p>
          ) : (
            localConnections.map((conn) => (
              <div
                key={conn.id}
                className="flex items-center justify-between rounded-row bg-faint px-3.5 py-2.5"
              >
                <div className="min-w-0">
                  <div className="truncate text-ui font-medium text-fg">{conn.name}</div>
                  <div className="truncate text-row-meta text-secondary">
                    {conn.groups.join(", ")}
                  </div>
                </div>
                <IconButton
                  label={`Revoke ${conn.name}`}
                  size="header"
                  onClick={() => void onRevokeConnection(conn.id)}
                >
                  <Trash2Icon size={15} strokeWidth={2.2} />
                </IconButton>
              </div>
            ))
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-scrim"
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className="app-no-drag fixed inset-x-0 top-composer-top z-50 mx-auto flex max-h-[min(30rem,72vh)] w-[min(560px,calc(100vw-32px))] flex-col overflow-clip rounded-composer border border-composer-border bg-composer text-fg shadow-composer outline-none"
      >
        {content}
      </div>
    </div>
  );
}
