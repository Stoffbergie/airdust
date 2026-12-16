import type { GlobalSearchResponse, NavSection } from "./workspaceTypes.ts";

export interface PaletteActionEntry {
  readonly key: string;
  readonly run: () => void;
}

export interface PaletteCallbacks {
  readonly onJumpTo: (section: NavSection, inboxId?: string, channelId?: string) => void;
  readonly onOpenChannel: (channelId: string) => void;
  readonly onOpenCompose: () => void;
  readonly onClose: () => void;
}

export interface PaletteOffsets {
  readonly bestIdx: number;
  readonly relatedStart: number;
  readonly channelsStart: number;
  readonly attachmentsStart: number;
  readonly composeIdx: number;
}

export function computePaletteOffsets(result: GlobalSearchResponse): PaletteOffsets {
  const bestCount = result.bestMatch !== undefined ? 1 : 0;
  const relatedStart = bestCount;
  const channelsStart = relatedStart + result.related.length;
  const attachmentsStart = channelsStart + result.channels.length;
  const composeIdx = attachmentsStart + result.attachments.length;
  return { bestIdx: 0, relatedStart, channelsStart, attachmentsStart, composeIdx };
}

function hasSearchHits(result: GlobalSearchResponse): boolean {
  return (
    result.bestMatch !== undefined ||
    result.related.length > 0 ||
    result.channels.length > 0 ||
    result.attachments.length > 0
  );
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

export function buildFlatPaletteActions(
  result: GlobalSearchResponse,
  cb: PaletteCallbacks,
): Array<PaletteActionEntry> {
  if (!hasSearchHits(result)) return [];
  const actions: Array<PaletteActionEntry> = [];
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
  actions.push({
    key: "action:compose",
    run: () => {
      cb.onClose();
      cb.onOpenCompose();
    },
  });
  return actions;
}
