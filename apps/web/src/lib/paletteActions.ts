import type { ChatChannel, GlobalSearchResponse, InboxItem, NavSection } from "./workspaceTypes.ts";

export interface PaletteActionEntry {
  readonly key: string;
  readonly run: () => void;
}

export interface PaletteUtilityEntry {
  readonly id: string;
  readonly label: string;
  readonly subtitle: string;
  readonly hint: string;
  readonly iconKind: NavSection | "compose";
  readonly keywords: ReadonlyArray<string>;
  readonly section?: NavSection | undefined;
  readonly isCompose?: boolean | undefined;
}

export interface PaletteCallbacks {
  readonly onJumpTo: (section: NavSection, inboxId?: string, channelId?: string) => void;
  readonly onOpenChannel: (channelId: string) => void;
  readonly onOpenCompose: () => void;
  readonly onClose: () => void;
}

export interface PaletteOffsets {
  readonly utilitiesStart: number;
  readonly bestIdx: number;
  readonly relatedStart: number;
  readonly channelsStart: number;
  readonly attachmentsStart: number;
  readonly composeIdx: number;
}

const UTILITY_COMMANDS: ReadonlyArray<PaletteUtilityEntry> = [
  {
    id: "util-calendar",
    label: "Open Calendar",
    subtitle: "Switch to Calendar view",
    hint: "View",
    iconKind: "calendar",
    keywords: ["calendar", "schedule", "events", "meetings", "week", "today"],
    section: "calendar",
  },
  {
    id: "util-inbox",
    label: "Open Inbox",
    subtitle: "Switch to Unified Inbox",
    hint: "View",
    iconKind: "inbox",
    keywords: ["inbox", "mail", "email", "triage"],
    section: "inbox",
  },
  {
    id: "util-chats",
    label: "Open Chats",
    subtitle: "Switch to Teams & Slack chats",
    hint: "View",
    iconKind: "chats",
    keywords: ["chats", "teams", "slack", "messages", "channels", "dm"],
    section: "chats",
  },
  {
    id: "util-notes",
    label: "Open Notes",
    subtitle: "Switch to Apple Notes library",
    hint: "View",
    iconKind: "notes",
    keywords: ["notes", "apple notes"],
    section: "notes",
  },
  {
    id: "util-reminders",
    label: "Open Reminders",
    subtitle: "Switch to Apple Reminders",
    hint: "View",
    iconKind: "reminders",
    keywords: ["reminders", "tasks", "todo"],
    section: "reminders",
  },
  {
    id: "util-agents",
    label: "Open Agents",
    subtitle: "Manage connected AI assistants",
    hint: "View",
    iconKind: "agents",
    keywords: ["agents", "claude", "codex", "mcp", "assistant"],
    section: "agents",
  },
  {
    id: "util-compose",
    label: "New email",
    subtitle: "Compose a new email",
    hint: "⌘N",
    iconKind: "compose",
    keywords: ["compose", "new email", "new message", "write", "send"],
    isCompose: true,
  },
];

function scoreUtility(entry: PaletteUtilityEntry, queryLower: string): number {
  if (queryLower.length === 0) return 0;
  const labelLower = entry.label.toLowerCase();
  if (labelLower === queryLower || entry.keywords.includes(queryLower)) return 100;
  if (labelLower.startsWith(queryLower) || entry.keywords.some((k) => k.startsWith(queryLower))) {
    return 80;
  }
  if (labelLower.includes(queryLower) || entry.keywords.some((k) => k.includes(queryLower))) {
    return 50;
  }
  return 0;
}

/** Matches utility views and commands strongly against a palette query (e.g., `"calendar"`). */
export function matchPaletteUtilities(query: string): Array<PaletteUtilityEntry> {
  const q = query.trim().toLowerCase();
  if (q.length === 0) return [];
  return UTILITY_COMMANDS.map((entry) => ({ entry, score: scoreUtility(entry, q) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((item) => item.entry);
}

export function computePaletteOffsets(
  result: GlobalSearchResponse | null,
  utilityCount: number,
): PaletteOffsets {
  const bestCount = result?.bestMatch !== undefined ? 1 : 0;
  const relatedLen = result?.related.length ?? 0;
  const channelsLen = result?.channels.length ?? 0;
  const attachmentsLen = result?.attachments.length ?? 0;
  const bestIdx = utilityCount;
  const relatedStart = bestIdx + bestCount;
  const channelsStart = relatedStart + relatedLen;
  const attachmentsStart = channelsStart + channelsLen;
  const composeIdx = attachmentsStart + attachmentsLen;
  return {
    utilitiesStart: 0,
    bestIdx,
    relatedStart,
    channelsStart,
    attachmentsStart,
    composeIdx,
  };
}

function jumpPaletteHit(
  cb: PaletteCallbacks,
  hit: {
    readonly targetSection: NavSection;
    readonly targetId: string;
    readonly channelId?: string | undefined;
  },
): void {
  cb.onJumpTo(
    hit.targetSection,
    hit.targetSection === "inbox" || hit.targetSection === "calendar" ? hit.targetId : undefined,
    hit.channelId,
  );
  cb.onClose();
}

function runUtilityEntry(cb: PaletteCallbacks, entry: PaletteUtilityEntry): void {
  if (entry.isCompose) {
    cb.onClose();
    cb.onOpenCompose();
    return;
  }
  if (entry.section !== undefined) {
    cb.onJumpTo(entry.section);
    cb.onClose();
  }
}

/** Builds flat keyboard-navigable actions for empty-query defaults (`CommandPaletteDefaults`). */
export function buildDefaultPaletteActions(
  allInboxItems: ReadonlyArray<InboxItem>,
  channels: ReadonlyArray<ChatChannel>,
  cb: PaletteCallbacks,
): Array<PaletteActionEntry> {
  const actions: Array<PaletteActionEntry> = [];
  for (const item of allInboxItems.slice(0, 6)) {
    actions.push({
      key: `def-inbox:${item.id}`,
      run: () => {
        cb.onJumpTo("inbox", item.id);
        cb.onClose();
      },
    });
  }
  for (const ch of channels.slice(0, 4)) {
    actions.push({
      key: `def-ch:${ch.id}`,
      run: () => {
        cb.onOpenChannel(ch.id);
        cb.onClose();
      },
    });
  }
  actions.push({
    key: "def-calendar",
    run: () => {
      cb.onJumpTo("calendar");
      cb.onClose();
    },
  });
  actions.push({
    key: "def-compose",
    run: () => {
      cb.onClose();
      cb.onOpenCompose();
    },
  });
  return actions;
}

/** Builds flat keyboard-navigable actions for search results + matched utilities. */
export function buildFlatPaletteActions(
  result: GlobalSearchResponse | null,
  utilities: ReadonlyArray<PaletteUtilityEntry>,
  cb: PaletteCallbacks,
): Array<PaletteActionEntry> {
  const actions: Array<PaletteActionEntry> = [];
  for (const util of utilities) {
    actions.push({ key: util.id, run: () => runUtilityEntry(cb, util) });
  }
  if (result !== null) {
    if (result.bestMatch !== undefined) {
      const hit = result.bestMatch;
      actions.push({ key: `best:${hit.id}`, run: () => jumpPaletteHit(cb, hit) });
    }
    for (const hit of result.related) {
      actions.push({ key: `rel:${hit.id}`, run: () => jumpPaletteHit(cb, hit) });
    }
    for (const ch of result.channels) {
      actions.push({
        key: `ch:${ch.id}`,
        run: () => {
          cb.onOpenChannel(ch.id);
          cb.onClose();
        },
      });
    }
    for (const att of result.attachments) {
      actions.push({
        key: `att:${att.id}`,
        run: () => {
          cb.onJumpTo(
            att.targetSection,
            att.targetSection === "inbox" ? att.targetId : undefined,
            att.targetSection === "chats" ? att.targetId : undefined,
          );
          cb.onClose();
        },
      });
    }
  }
  if (actions.length > 0) {
    actions.push({
      key: "action:compose",
      run: () => {
        cb.onClose();
        cb.onOpenCompose();
      },
    });
  }
  return actions;
}
