import { ArrowLeftIcon, CheckIcon, CopyIcon, SearchIcon, Trash2Icon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import type {
  Conversation,
  CreatedLocalConnection,
  LocalConnection,
  ThemeMode,
  ThemeState,
} from "@teamdust/contracts";

import type { Place } from "./NavRail.tsx";
import { Button } from "./ui/button.tsx";
import { Dialog } from "./ui/dialog.tsx";
import { IconButton } from "./ui/icon-button.tsx";
import { ICON, SMALL_ICON } from "./ui/icons.tsx";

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

const APPEARANCE_WORDS: Record<ThemeMode, string> = {
  system: "Match system",
  light: "Light",
  dark: "Dark",
};

const FIELD =
  "h-icon-button min-w-0 select-text rounded-button border border-hairline-strong bg-field px-3 text-ui text-fg outline-none transition-colors duration-120 focus:border-muted";

function SubviewHeader({ title, onBack }: { readonly title: string; readonly onBack: () => void }) {
  return (
    <div className="flex h-field shrink-0 items-center gap-2 border-b border-panel-divider pr-5 pl-3">
      <IconButton label="Back to commands" onClick={onBack}>
        <ArrowLeftIcon {...ICON} />
      </IconButton>
      <h2 className="text-heading text-fg">{title}</h2>
    </div>
  );
}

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
  const [revokeArmedId, setRevokeArmedId] = useState<string | null>(null);
  const [refocusRevokeId, setRefocusRevokeId] = useState<string | null>(null);
  const listboxRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const keyboardNavRef = useRef(false);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const baseActions: Array<PaletteAction> = [
      ...actions,
      {
        id: "open-themes",
        label: "Change theme and appearance",
        detail: APPEARANCE_WORDS[themeState?.choice.appearance ?? "system"],
        group: "Preferences",
        keywords: "dark light theme color grove ocean ember iris mode",
        run: () => setView("themes"),
      },
      {
        id: "open-connections",
        label: "Connect an agent",
        detail: "CLI and MCP",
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
        id: "go-saved",
        label: "Saved",
        group: "Go to",
        run: () => {
          onSelectPlace("saved");
          onClose();
        },
      },
      {
        id: "go-snoozed",
        label: "Snoozed",
        group: "Go to",
        run: () => {
          onSelectPlace("snoozed");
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
        label: conv.teamName ? `${conv.teamName} / ${conv.title}` : conv.title,
        group: conv.kind === "channel" ? "Channels" : "Chats",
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

  useEffect(() => {
    if (view === "root") return;
    bodyRef.current?.querySelector<HTMLElement>("[data-autofocus], input")?.focus();
  }, [view]);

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

  const disarmRevoke = (refocusId: string | null) => {
    setRefocusRevokeId(refocusId);
    setRevokeArmedId(null);
  };

  const backToRoot = () => {
    setView("root");
    disarmRevoke(null);
  };

  let content: React.ReactNode;
  if (view === "root") {
    content = (
      <div className="flex min-h-0 flex-col">
        <div className="flex h-field shrink-0 items-center gap-3 border-b border-panel-divider px-5">
          <SearchIcon {...ICON} className="shrink-0 text-icon" aria-hidden="true" />
          <input
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-results"
            aria-activedescendant={activeItemId === null ? undefined : `palette-${activeItemId}`}
            autoFocus
            autoComplete="off"
            spellCheck={false}
            value={query}
            aria-label="Find a command, chat or channel"
            placeholder="Find a command, chat or channel"
            onChange={(event) => {
              keyboardNavRef.current = true;
              setQuery(event.target.value);
              setHighlight(0);
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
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
            className="h-full min-w-0 flex-1 bg-transparent text-ui text-fg outline-none select-text"
          />
        </div>

        <div
          ref={listboxRef}
          id="palette-results"
          role="listbox"
          aria-label="Results"
          className="min-h-0 flex-1 scroll-pb-6 overflow-y-auto overscroll-contain p-1.5"
        >
          {items.length === 0 ? (
            <p className="flex h-option items-center px-3.5 text-ui text-secondary">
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
                      className={`px-3.5 pb-1 text-meta text-muted ${index === 0 ? "pt-2" : "pt-3.5"}`}
                    >
                      {item.group}
                    </div>
                  ) : null}
                  <button
                    type="button"
                    role="option"
                    id={`palette-${item.id}`}
                    tabIndex={-1}
                    aria-selected={index === activeIndex}
                    data-palette-item={item.id}
                    onPointerMove={() => {
                      keyboardNavRef.current = false;
                      if (index !== activeIndex) setHighlight(index);
                    }}
                    onClick={item.run}
                    className={`flex h-option w-full items-center gap-3 rounded-row px-3.5 text-left text-ui ${
                      index === activeIndex ? "bg-popover-chosen" : ""
                    }`}
                  >
                    <span className="min-w-0 flex-1 truncate text-fg">{item.label}</span>
                    {item.detail ? (
                      <span className="max-w-[45%] shrink-0 truncate text-label text-secondary">
                        {item.detail}
                      </span>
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
      <div className="flex min-h-0 flex-col">
        <SubviewHeader title="Theme and appearance" onBack={backToRoot} />
        <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
          <div className="px-3.5 pt-2 pb-1.5 text-meta text-muted">Appearance</div>
          <div
            role="group"
            aria-label="Appearance"
            className="mx-3.5 mb-2 flex rounded-button p-0.5 ring-1 ring-hairline-strong ring-inset"
          >
            {(["system", "light", "dark"] as const).map((mode) => {
              const chosen = themeState?.choice.appearance === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={chosen}
                  data-autofocus={chosen ? "" : undefined}
                  onClick={() => onSetAppearance(mode)}
                  className={`flex h-7 flex-1 items-center justify-center rounded-segment px-3 text-label focus-inset transition-[scale,background-color,color] duration-120 ease-(--ease-out-quick) active:[scale:var(--motion-press-scale)] ${
                    chosen ? "bg-chip font-medium text-fg" : "text-secondary hover:text-fg"
                  }`}
                >
                  {APPEARANCE_WORDS[mode]}
                </button>
              );
            })}
          </div>

          <div className="px-3.5 pt-2.5 pb-1 text-meta text-muted">Theme</div>
          {(themeState?.themes ?? []).map((theme) => {
            const chosen =
              themeState?.choice.dark === theme.id || themeState?.choice.light === theme.id;
            return (
              <button
                key={theme.id}
                type="button"
                aria-pressed={chosen}
                onClick={() => onSelectTheme(theme.id)}
                className="flex h-option w-full items-center justify-between rounded-row px-3.5 text-left text-ui text-fg focus-inset hover:bg-popover-chosen"
              >
                <span>{theme.file.name}</span>
                {chosen ? <CheckIcon {...ICON} aria-hidden="true" /> : null}
              </button>
            );
          })}
        </div>
      </div>
    );
  } else {
    content = (
      <div className="flex min-h-0 flex-col">
        <SubviewHeader title="Connect an agent" onBack={backToRoot} />
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-4 pb-5">
          <p className="max-w-[60ch] text-label text-secondary">
            A token lets the Teamdust CLI or an MCP client on this Mac read and act in Teams as you.
          </p>

          <form onSubmit={(event) => void handleCreateToken(event)} className="mt-3 flex gap-2">
            <input
              type="text"
              autoFocus
              autoComplete="off"
              aria-label="Name for the new token"
              value={newConnName}
              onChange={(event) => setNewConnName(event.target.value)}
              placeholder="Name it after the agent, like Claude Code"
              className={`${FIELD} flex-1`}
            />
            <Button tone="main" type="submit" disabled={newConnName.trim().length === 0}>
              Create token
            </Button>
          </form>

          {createdToken !== null ? (
            <div className="mt-4">
              <p className="text-label text-fg">
                Token for {createdToken.connection.name}. Copy it now; it won’t be shown again.
              </p>
              <div className="mt-2 flex items-center gap-2">
                <code className="flex h-icon-button min-w-0 flex-1 items-center truncate rounded-button bg-soft px-3 font-mono text-code text-fg select-all">
                  {createdToken.token}
                </code>
                <Button
                  tone="soft"
                  className="w-24"
                  onClick={() => void copyToken(createdToken.token)}
                >
                  {copied ? <CheckIcon {...SMALL_ICON} /> : <CopyIcon {...SMALL_ICON} />}
                  {copied ? "Copied" : "Copy"}
                </Button>
              </div>
            </div>
          ) : null}

          <h3 className="mt-5 border-b border-panel-divider pb-1.5 text-meta font-normal text-muted">
            Tokens
          </h3>
          {localConnections.length === 0 ? (
            <p className="pt-3 text-label text-secondary">
              None yet. Create one above, or run{" "}
              <code className="rounded-clip bg-soft px-1.5 py-px font-mono text-code text-fg-read">
                teamdust init
              </code>{" "}
              in a terminal.
            </p>
          ) : (
            <ul>
              {localConnections.map((conn) => (
                <li
                  key={conn.id}
                  className="flex h-12 items-center gap-3 border-b border-panel-divider"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-ui text-fg">{conn.name}</div>
                    <div className="truncate text-meta text-secondary">
                      {conn.groups.join(", ")}
                    </div>
                  </div>
                  {revokeArmedId === conn.id ? (
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        tone="plain"
                        size="small"
                        className="text-danger hover:text-danger"
                        onClick={() => {
                          disarmRevoke(null);
                          bodyRef.current?.querySelector<HTMLElement>("input")?.focus();
                          void onRevokeConnection(conn.id);
                        }}
                      >
                        Revoke
                      </Button>
                      <Button
                        tone="plain"
                        size="small"
                        autoFocus
                        onClick={() => disarmRevoke(conn.id)}
                      >
                        Keep
                      </Button>
                    </div>
                  ) : (
                    <IconButton
                      label={`Revoke ${conn.name}`}
                      autoFocus={refocusRevokeId === conn.id}
                      onBlur={() => {
                        if (refocusRevokeId === conn.id) setRefocusRevokeId(null);
                      }}
                      onClick={() => {
                        setRefocusRevokeId(null);
                        setRevokeArmedId(conn.id);
                      }}
                    >
                      <Trash2Icon {...ICON} />
                    </IconButton>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    );
  }

  return (
    <Dialog
      label="Command palette"
      onClose={onClose}
      placement="top"
      instant
      className="max-h-[min(30rem,72vh)] w-[min(560px,calc(100vw-32px))]"
    >
      <div
        ref={bodyRef}
        className="flex min-h-0 flex-1 flex-col"
        onKeyDown={(event) => {
          if (event.key === "Escape" && view !== "root") {
            event.stopPropagation();
            if (revokeArmedId !== null) {
              disarmRevoke(revokeArmedId);
            } else {
              backToRoot();
            }
          }
        }}
      >
        {content}
      </div>
    </Dialog>
  );
}
