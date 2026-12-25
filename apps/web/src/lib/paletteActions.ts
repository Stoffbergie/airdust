import type { ChatChannel, GlobalSearchResponse, InboxItem, NavSection } from "./workspaceTypes.ts";

/** Opens a section, and in it one item, conversation or thread reply. */
export type JumpTo = (
  section: NavSection,
  targetId?: string,
  channelId?: string,
  threadParentId?: string,
) => void;

/** A keyboard-navigable row. Its key stays the same wherever the row moves in the list. */
export interface PaletteActionEntry {
  readonly key: string;
  readonly run: () => void;
}

export interface PaletteUtilityEntry {
  readonly id: string;
  readonly label: string;
  readonly subtitle: string;
  readonly iconKind: NavSection | "compose";
  readonly keywords: ReadonlyArray<string>;
  readonly section?: NavSection | undefined;
  readonly isCompose?: boolean | undefined;
}

export interface PaletteCallbacks {
  readonly onJumpTo: JumpTo;
  readonly onOpenChannel: (channelId: string) => void;
  readonly onOpenCompose: () => void;
  readonly onClose: () => void;
}

/** Commands named by the query go above the results, looser synonyms below them. */
export interface PaletteUtilityMatches {
  readonly named: ReadonlyArray<PaletteUtilityEntry>;
  readonly related: ReadonlyArray<PaletteUtilityEntry>;
  readonly offersCompose: boolean;
}

export interface PaletteOffsets {
  readonly bestIdx: number;
  readonly relatedStart: number;
  readonly channelsStart: number;
  readonly attachmentsStart: number;
  readonly relatedUtilitiesStart: number;
  readonly composeIdx: number;
}

const UTILITY_COMMANDS: ReadonlyArray<PaletteUtilityEntry> = [
  {
    id: "util-calendar",
    label: "Open Calendar",
    subtitle: "Switch to Calendar view",
    iconKind: "calendar",
    keywords: ["calendar", "schedule", "events", "meetings", "week", "today"],
    section: "calendar",
  },
  {
    id: "util-inbox",
    label: "Open Inbox",
    subtitle: "Switch to Unified Inbox",
    iconKind: "inbox",
    keywords: ["inbox", "mail", "email", "triage"],
    section: "inbox",
  },
  {
    id: "util-chats",
    label: "Open Chats",
    subtitle: "Switch to Teams & Slack chats",
    iconKind: "chats",
    keywords: ["chats", "teams", "slack", "messages", "channels", "dm"],
    section: "chats",
  },
  {
    id: "util-notes",
    label: "Open Notes",
    subtitle: "Switch to Apple Notes library",
    iconKind: "notes",
    keywords: ["notes", "apple notes"],
    section: "notes",
  },
  {
    id: "util-reminders",
    label: "Open Reminders",
    subtitle: "Switch to Apple Reminders",
    iconKind: "reminders",
    keywords: ["reminders", "tasks", "todo"],
    section: "reminders",
  },
  {
    id: "util-agents",
    label: "Open Agents",
    subtitle: "Manage connected AI assistants",
    iconKind: "agents",
    keywords: ["agents", "claude", "codex", "mcp", "assistant"],
    section: "agents",
  },
  {
    id: "util-compose",
    label: "New email",
    subtitle: "Compose a new email",
    iconKind: "compose",
    keywords: ["compose", "new email", "new message", "write", "send"],
    isCompose: true,
  },
];

const MIN_NAME_LENGTH = 2;

/** Whether a query spells out a command: past its verb, or by the name of the view it opens. */
function isNamedByQuery(entry: PaletteUtilityEntry, query: string): boolean {
  const label = entry.label.toLowerCase();
  const verbLength = label.indexOf(" ") + 1;
  if (label.startsWith(query)) return query.length > verbLength;
  if (entry.isCompose || query.length < MIN_NAME_LENGTH) return false;
  return label.slice(verbLength).startsWith(query);
}

/** Whether a query only touches on a command, by its verb or by a synonym. */
function isRelatedToQuery(entry: PaletteUtilityEntry, query: string): boolean {
  if (entry.keywords.includes(query)) return true;
  return query.length >= MIN_NAME_LENGTH && entry.label.toLowerCase().startsWith(query);
}

/** Matches app views and commands against a palette query such as `calendar`. */
export function matchPaletteUtilities(query: string): PaletteUtilityMatches {
  const q = query.trim().toLowerCase();
  const named = UTILITY_COMMANDS.filter((entry) => isNamedByQuery(entry, q));
  const related = UTILITY_COMMANDS.filter(
    (entry) => !named.includes(entry) && isRelatedToQuery(entry, q),
  );
  return {
    named,
    related: related.filter((entry) => !entry.isCompose),
    offersCompose: related.some((entry) => entry.isCompose),
  };
}

/** Whether a query lists a command, also when the search itself finds nothing. */
export function hasPaletteUtility(query: string): boolean {
  const q = query.trim().toLowerCase();
  return UTILITY_COMMANDS.some((entry) => isNamedByQuery(entry, q) || isRelatedToQuery(entry, q));
}

export function computePaletteOffsets(
  result: GlobalSearchResponse | null,
  utilities: PaletteUtilityMatches,
): PaletteOffsets {
  const bestIdx = utilities.named.length;
  const channelsStart = bestIdx + (result?.bestMatch !== undefined ? 1 : 0);
  const relatedStart = channelsStart + (result?.channels.length ?? 0);
  const attachmentsStart = relatedStart + (result?.related.length ?? 0);
  const relatedUtilitiesStart = attachmentsStart + (result?.attachments.length ?? 0);
  return {
    bestIdx,
    relatedStart,
    channelsStart,
    attachmentsStart,
    relatedUtilitiesStart,
    composeIdx: relatedUtilitiesStart + utilities.related.length,
  };
}

function jumpPaletteHit(
  cb: PaletteCallbacks,
  hit: {
    readonly targetSection: NavSection;
    readonly targetId: string;
    readonly channelId?: string | undefined;
    readonly threadParentId?: string | undefined;
  },
): void {
  cb.onJumpTo(hit.targetSection, hit.targetId, hit.channelId, hit.threadParentId);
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
  recentItems: ReadonlyArray<InboxItem>,
  channels: ReadonlyArray<ChatChannel>,
  cb: PaletteCallbacks,
): Array<PaletteActionEntry> {
  const actions: Array<PaletteActionEntry> = [];
  for (const item of recentItems.slice(0, 6)) {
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
  utilities: PaletteUtilityMatches,
  cb: PaletteCallbacks,
): Array<PaletteActionEntry> {
  const actions: Array<PaletteActionEntry> = [];
  const toHitAction = (hit: GlobalSearchResponse["related"][number]): PaletteActionEntry => ({
    key: `hit:${hit.id}`,
    run: () => jumpPaletteHit(cb, hit),
  });
  for (const util of utilities.named) {
    actions.push({ key: util.id, run: () => runUtilityEntry(cb, util) });
  }
  if (result !== null) {
    if (result.bestMatch !== undefined) {
      const hit = result.bestMatch;
      actions.push(toHitAction(hit));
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
    actions.push(...result.related.map(toHitAction));
    for (const att of result.attachments) {
      actions.push({
        key: `att:${att.id}`,
        run: () => jumpPaletteHit(cb, att),
      });
    }
  }
  for (const util of utilities.related) {
    actions.push({ key: util.id, run: () => runUtilityEntry(cb, util) });
  }
  if (actions.length > 0 || utilities.offersCompose) {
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
