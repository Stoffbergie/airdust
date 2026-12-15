import type {
  Conversation,
  CreatedLocalConnection,
  LocalConnection,
  ThemeMode,
  ThemeState,
} from "@teamdust/contracts";
import { Check, Copy, KeyRound, Keyboard, Palette, Plus, Search, Trash2, X } from "lucide-react";
import { useMemo, useState } from "react";

import type { Place } from "./NavRail.tsx";

export interface PaletteAction {
  readonly id: string;
  readonly label: string;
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
  readonly onSelectPlace: (place: Place) => void;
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
  const [view, setView] = useState<PaletteView>("root");
  const [newConnName, setNewConnName] = useState("");
  const [createdToken, setCreatedToken] = useState<CreatedLocalConnection | null>(null);
  const [copied, setCopied] = useState(false);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const baseActions: Array<PaletteAction> = [
      ...actions,
      {
        id: "open-themes",
        label: "Themes & appearance",
        group: "Preferences",
        keywords: "dark light theme color grove ocean ember iris",
        run: () => setView("themes"),
      },
      {
        id: "open-connections",
        label: "Connect an agent (CLI & MCP tokens)",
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
        label: "Go to Chats",
        group: "Navigate",
        run: () => {
          onSelectPlace("chats");
          onClose();
        },
      },
      {
        id: "go-unread",
        label: "Go to Unread",
        group: "Navigate",
        run: () => {
          onSelectPlace("unread");
          onClose();
        },
      },
      {
        id: "go-activity",
        label: "Go to Activity",
        group: "Navigate",
        run: () => {
          onSelectPlace("activity");
          onClose();
        },
      },
      {
        id: "go-calendar",
        label: "Go to Calendar",
        group: "Navigate",
        run: () => {
          onSelectPlace("calendar");
          onClose();
        },
      },
      {
        id: "go-search",
        label: "Go to Global Search",
        group: "Navigate",
        run: () => {
          onSelectPlace("search");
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
              (item.keywords?.toLowerCase().includes(q) ?? false),
          );

    const matchingConversations = conversations
      .map((conv) => ({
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
          item.keywords.toLowerCase().includes(q),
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
  ]);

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
      <>
        <div className="flex items-center gap-2.5 border-b border-[var(--hairline)] px-4 py-3">
          <Search className="size-4 text-[var(--icon)]" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") onClose();
              if (event.key === "Enter" && items[0]) {
                event.preventDefault();
                items[0].run();
              }
            }}
            placeholder="Type a command, chat, or channel..."
            className="w-full bg-transparent text-[14px] text-[var(--fg)] placeholder:text-[var(--muted)] outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close palette"
            className="rounded p-1 text-[var(--icon)] hover:bg-[var(--soft)]"
          >
            <X className="size-4" />
          </button>
        </div>
        <div className="max-h-96 overflow-y-auto p-2">
          {items.length === 0 ? (
            <p className="py-8 text-center text-[13px] text-[var(--muted)]">
              No matching commands.
            </p>
          ) : (
            items.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={item.run}
                className="flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-[13.5px] text-[var(--fg)] hover:bg-[var(--soft)]"
              >
                <span className="truncate">{item.label}</span>
                <span className="ml-3 shrink-0 text-[11.5px] text-[var(--muted)]">
                  {item.group}
                </span>
              </button>
            ))
          )}
        </div>
      </>
    );
  } else if (view === "themes") {
    content = (
      <div className="p-4">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2 text-[14px] font-semibold text-[var(--fg)]">
            <Palette className="size-4 text-[var(--icon)]" />
            Themes & appearance
          </div>
          <button
            type="button"
            onClick={() => setView("root")}
            className="rounded px-2 py-1 text-[12px] text-[var(--muted)] hover:bg-[var(--soft)]"
          >
            Back
          </button>
        </div>

        <div className="mb-4 flex gap-1.5">
          {(["system", "light", "dark"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => onSetAppearance(mode)}
              className={`flex-1 rounded-md border px-3 py-1.5 text-[13px] capitalize ${
                themeState?.choice.appearance === mode
                  ? "border-[var(--accent)] bg-[var(--accent-soft)] font-medium text-[var(--fg)]"
                  : "border-[var(--hairline-strong)] text-[var(--secondary)] hover:bg-[var(--soft)]"
              }`}
            >
              {mode}
            </button>
          ))}
        </div>

        <div className="space-y-1">
          {(themeState?.themes ?? []).map((theme) => {
            const active =
              themeState?.choice.dark === theme.id || themeState?.choice.light === theme.id;
            return (
              <button
                key={theme.id}
                type="button"
                onClick={() => onSelectTheme(theme.id)}
                className="flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-[13.5px] text-[var(--fg)] hover:bg-[var(--soft)]"
              >
                <span>{theme.file.name}</span>
                {active ? <Check className="size-4 text-[var(--accent)]" /> : null}
              </button>
            );
          })}
        </div>
      </div>
    );
  } else {
    content = (
      <div className="p-4">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2 text-[14px] font-semibold text-[var(--fg)]">
            <KeyRound className="size-4 text-[var(--icon)]" />
            CLI & MCP Connections
          </div>
          <button
            type="button"
            onClick={() => setView("root")}
            className="rounded px-2 py-1 text-[12px] text-[var(--muted)] hover:bg-[var(--soft)]"
          >
            Back
          </button>
        </div>

        <form onSubmit={(event) => void handleCreateToken(event)} className="mb-3 flex gap-2">
          <input
            type="text"
            value={newConnName}
            onChange={(event) => setNewConnName(event.target.value)}
            placeholder="Agent or tool name (e.g. Claude Desktop)"
            className="flex-1 rounded-md border border-[var(--hairline-strong)] bg-[var(--faint)] px-3 py-1.5 text-[13px] text-[var(--fg)] outline-none focus:border-[var(--accent)]"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1 rounded-md bg-[var(--accent)] px-3 py-1.5 text-[12.5px] font-medium text-white"
          >
            <Plus className="size-3.5" />
            Create
          </button>
        </form>

        {createdToken !== null ? (
          <div className="mb-3 rounded-lg border border-[var(--accent)] bg-[var(--accent-soft)] p-3 text-[12.5px]">
            <div className="font-medium text-[var(--fg)]">
              Token for {createdToken.connection.name} (shown once)
            </div>
            <div className="mt-1.5 flex items-center gap-2">
              <code className="flex-1 truncate rounded bg-[var(--ground)] px-2 py-1 font-mono text-[12px]">
                {createdToken.token}
              </code>
              <button
                type="button"
                onClick={() => void copyToken(createdToken.token)}
                className="inline-flex items-center gap-1 rounded bg-[var(--ground)] px-2 py-1 text-[12px]"
              >
                <Copy className="size-3.5" />
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
          </div>
        ) : null}

        <div className="max-h-60 space-y-1.5 overflow-y-auto">
          {localConnections.length === 0 ? (
            <p className="py-4 text-center text-[13px] text-[var(--muted)]">
              No local tokens yet. Create one here or run `teamdust init` in your terminal.
            </p>
          ) : (
            localConnections.map((conn) => (
              <div
                key={conn.id}
                className="flex items-center justify-between rounded-md border border-[var(--hairline)] px-3 py-2"
              >
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-medium text-[var(--fg)]">
                    {conn.name}
                  </div>
                  <div className="truncate text-[11.5px] text-[var(--muted)]">
                    {conn.groups.join(", ")}
                  </div>
                </div>
                <button
                  type="button"
                  aria-label={`Revoke ${conn.name}`}
                  onClick={() => void onRevokeConnection(conn.id)}
                  className="rounded p-1.5 text-[var(--icon)] hover:bg-[var(--soft)] hover:text-[var(--danger)]"
                >
                  <Trash2 className="size-3.5" />
                </button>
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
      className="fixed inset-0 z-50 flex items-start justify-center bg-[var(--scrim)] px-4 pt-20"
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-xl overflow-hidden rounded-xl border border-[var(--popover-border)] bg-[var(--popover)] shadow-[var(--shadow-popover)]"
      >
        {content}
        {view === "root" ? (
          <div className="flex items-center justify-between border-t border-[var(--hairline)] px-4 py-2 text-[11.5px] text-[var(--muted)]">
            <span className="inline-flex items-center gap-1.5">
              <Keyboard className="size-3.5" />
              Teamdust Command Palette
            </span>
            <span>Enter to run · Esc to close</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
