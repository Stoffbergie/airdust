import { Calendar, FileText, Mail, Paperclip, SquarePen } from "lucide-react";

import { computePaletteOffsets, type PaletteActionEntry } from "../lib/paletteActions.ts";
import type { GlobalSearchResponse } from "../lib/workspaceTypes.ts";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { ChannelEmblem } from "./ui/channel-emblem.tsx";

const ITEM_CLASS =
  "mx-2.5 flex h-[44px] w-[calc(100%-20px)] cursor-pointer items-center justify-between gap-3 rounded-[9px] px-2.5 text-left text-[13.5px] transition-colors";

function hitBadgeKind(kind: string): "calendar" | "channel" | "mail" {
  if (kind === "calendar") return "calendar";
  if (kind === "channel") return "channel";
  return "mail";
}

function HitIcon({
  kind,
  initials,
  tint,
  avatarUrl,
  channelId,
}: {
  readonly kind: string;
  readonly initials?: string | undefined;
  readonly tint?: "a" | "b" | "c" | "d" | "e" | "f" | "g" | undefined;
  readonly avatarUrl?: string | undefined;
  readonly channelId?: string | undefined;
}) {
  if (kind === "note" || kind === "reminder" || kind === "calendar") {
    return (
      <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] bg-surface-subtle text-ink-secondary">
        {kind === "calendar" ? <Calendar size={13.5} /> : <FileText size={13.5} />}
      </span>
    );
  }
  if (initials !== undefined || avatarUrl !== undefined || channelId !== undefined) {
    return (
      <AvatarBadge
        kind={hitBadgeKind(kind)}
        initials={initials}
        tint={tint}
        avatarUrl={avatarUrl}
        channelId={channelId}
        size="sm"
      />
    );
  }
  return (
    <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] bg-surface-subtle text-ink-secondary">
      <Mail size={13.5} />
    </span>
  );
}

function BestMatchRow(props: {
  readonly hit: NonNullable<GlobalSearchResponse["bestMatch"]>;
  readonly active: boolean;
  readonly onHover: () => void;
  readonly onSelect: () => void;
}) {
  const { hit } = props;
  return (
    <div>
      <div className="px-5 pt-2.5 pb-1 text-[11.5px] font-medium text-ink-muted">Best match</div>
      <button
        type="button"
        onMouseEnter={props.onHover}
        onClick={props.onSelect}
        className={`${ITEM_CLASS} ${props.active ? "bg-surface-selected" : ""}`}
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <HitIcon
            kind={hit.kind}
            initials={hit.initials}
            tint={hit.tint}
            avatarUrl={hit.avatarUrl}
            channelId={hit.channelId}
          />
          <span className="min-w-0">
            <span className="block truncate font-semibold text-ink">{hit.title}</span>
            <span className="block truncate text-[12px] text-ink-muted">
              {hit.subtitle} · {hit.snippet}
            </span>
          </span>
        </span>
        <span className="shrink-0 text-[12px] text-ink-muted tabular-nums">{hit.time}</span>
      </button>
    </div>
  );
}

function RelatedHitsGroup(props: {
  readonly hits: GlobalSearchResponse["related"];
  readonly startIdx: number;
  readonly activeIndex: number;
  readonly onHoverIndex: (idx: number) => void;
  readonly onRunIndex: (idx: number) => void;
}) {
  if (props.hits.length === 0) return null;
  return (
    <div>
      <div className="px-5 pt-2.5 pb-1 text-[11.5px] font-medium text-ink-muted">Related</div>
      {props.hits.map((hit, i) => {
        const idx = props.startIdx + i;
        return (
          <button
            key={hit.id}
            type="button"
            onMouseEnter={() => props.onHoverIndex(idx)}
            onClick={() => props.onRunIndex(idx)}
            className={`${ITEM_CLASS} ${props.activeIndex === idx ? "bg-surface-selected" : ""}`}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <HitIcon
                kind={hit.kind}
                initials={hit.initials}
                tint={hit.tint}
                avatarUrl={hit.avatarUrl}
                channelId={hit.channelId}
              />
              <span className="max-w-[55%] shrink-0 truncate font-semibold text-ink">
                {hit.title}
              </span>
              <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink-muted">
                {hit.snippet}
              </span>
            </span>
            <span className="shrink-0 text-[12px] text-ink-muted tabular-nums">{hit.time}</span>
          </button>
        );
      })}
    </div>
  );
}

function ChannelsAndAttachmentsGroups(props: {
  readonly result: GlobalSearchResponse;
  readonly channelsStart: number;
  readonly attachmentsStart: number;
  readonly activeIndex: number;
  readonly onHoverIndex: (idx: number) => void;
  readonly onRunIndex: (idx: number) => void;
}) {
  return (
    <>
      {props.result.channels.length > 0 && (
        <div>
          <div className="px-5 pt-2.5 pb-1 text-[11.5px] font-medium text-ink-muted">Channels</div>
          {props.result.channels.map((ch, i) => {
            const idx = props.channelsStart + i;
            return (
              <button
                key={ch.id}
                type="button"
                onMouseEnter={() => props.onHoverIndex(idx)}
                onClick={() => props.onRunIndex(idx)}
                className={`${ITEM_CLASS} ${props.activeIndex === idx ? "bg-surface-selected" : ""}`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <ChannelEmblem channelId={ch.id} size="sm" />
                  <span className="truncate font-medium text-ink">#{ch.name}</span>
                  <span className="truncate text-[12px] text-ink-muted">{ch.workspaceName}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}
      {props.result.attachments.length > 0 && (
        <div>
          <div className="px-5 pt-2.5 pb-1 text-[11.5px] font-medium text-ink-muted">
            Attachments
          </div>
          {props.result.attachments.map((att, i) => {
            const idx = props.attachmentsStart + i;
            return (
              <button
                key={att.id}
                type="button"
                onMouseEnter={() => props.onHoverIndex(idx)}
                onClick={() => props.onRunIndex(idx)}
                className={`${ITEM_CLASS} ${props.activeIndex === idx ? "bg-surface-selected" : ""}`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <Paperclip size={14} className="shrink-0 text-ink-secondary" />
                  <span className="truncate font-medium text-ink">{att.name}</span>
                </span>
                <span className="shrink-0 text-[12px] text-ink-muted tabular-nums">
                  {att.sizeLabel}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}

/** Renders live FTS5 search hits grouped into Best Match, Related, Channels, Attachments (`09`). */
export function CommandPaletteHits(props: {
  readonly query: string;
  readonly loading: boolean;
  readonly error: boolean;
  readonly result: GlobalSearchResponse | null;
  readonly activeIndex: number;
  readonly onHoverIndex: (idx: number) => void;
  readonly flatActions: ReadonlyArray<PaletteActionEntry>;
}) {
  if (props.loading) {
    return (
      <div className="px-5 py-7 text-center text-[13px] text-ink-muted">
        Searching “{props.query}”…
      </div>
    );
  }
  if (props.error) {
    return (
      <div className="px-5 py-7 text-center text-[13px] text-ink-muted">
        Search unavailable right now.
      </div>
    );
  }
  const { result } = props;
  if (result === null || props.flatActions.length === 0) {
    return (
      <div className="px-5 py-7 text-center text-[13.5px] text-ink-muted">
        No local matches found for “{props.query}”
      </div>
    );
  }

  const offsets = computePaletteOffsets(result);
  const runAt = (idx: number) => props.flatActions[idx]?.run();
  return (
    <>
      {result.bestMatch !== undefined && (
        <BestMatchRow
          hit={result.bestMatch}
          active={props.activeIndex === offsets.bestIdx}
          onHover={() => props.onHoverIndex(offsets.bestIdx)}
          onSelect={() => runAt(offsets.bestIdx)}
        />
      )}
      <RelatedHitsGroup
        hits={result.related}
        startIdx={offsets.relatedStart}
        activeIndex={props.activeIndex}
        onHoverIndex={props.onHoverIndex}
        onRunIndex={runAt}
      />
      <ChannelsAndAttachmentsGroups
        result={result}
        channelsStart={offsets.channelsStart}
        attachmentsStart={offsets.attachmentsStart}
        activeIndex={props.activeIndex}
        onHoverIndex={props.onHoverIndex}
        onRunIndex={runAt}
      />
      <div className="mt-1 border-t border-hairline pt-1">
        <button
          type="button"
          onMouseEnter={() => props.onHoverIndex(offsets.composeIdx)}
          onClick={() => runAt(offsets.composeIdx)}
          className={`${ITEM_CLASS} ${props.activeIndex === offsets.composeIdx ? "bg-surface-selected" : ""}`}
        >
          <span className="flex min-w-0 items-center gap-2.5">
            <SquarePen size={14} className="shrink-0 text-ink-secondary" />
            <span className="font-medium text-ink">New message</span>
          </span>
          <kbd className="text-[11px] text-ink-muted">⌘N</kbd>
        </button>
      </div>
    </>
  );
}
