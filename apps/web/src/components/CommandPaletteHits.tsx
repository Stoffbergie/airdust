import { Paperclip, SquarePen } from "lucide-react";

import {
  computePaletteOffsets,
  hasPaletteUtility,
  type PaletteActionEntry,
  type PaletteUtilityEntry,
  type PaletteUtilityMatches,
} from "../lib/paletteActions.ts";
import type { GlobalSearchResponse } from "../lib/workspaceTypes.ts";
import { CommandPaletteNote } from "./CommandPaletteNote.tsx";
import { PaletteItemIcon } from "./PaletteItemIcon.tsx";
import { chatAppOf } from "./ui/avatar-marks.tsx";
import { ChannelEmblem } from "./ui/channel-emblem.tsx";

const ITEM_CLASS =
  "mx-2.5 flex h-[44px] w-[calc(100%-20px)] cursor-pointer items-center justify-between gap-3 rounded-[9px] px-2.5 text-left text-[13.5px]";

interface PaletteGroupProps {
  readonly startIdx: number;
  readonly activeIndex: number;
  readonly onHoverIndex: (idx: number) => void;
  readonly onRunIndex: (idx: number) => void;
}

function UtilityGroup(
  props: PaletteGroupProps & {
    readonly utilities: ReadonlyArray<PaletteUtilityEntry>;
  },
) {
  if (props.utilities.length === 0) return null;
  return (
    <div>
      <div className="px-5 pt-2.5 pb-1 text-[11.5px] font-medium text-ink-muted">Jump to</div>
      {props.utilities.map((util, i) => {
        const idx = props.startIdx + i;
        return (
          <button
            key={util.id}
            type="button"
            data-palette-active={props.activeIndex === idx ? "true" : undefined}
            onMouseMove={() => props.onHoverIndex(idx)}
            onClick={() => props.onRunIndex(idx)}
            className={`${ITEM_CLASS} ${props.activeIndex === idx ? "bg-surface-selected" : ""}`}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <PaletteItemIcon kind="utility" utilityKind={util.iconKind} />
              <span className="truncate font-semibold text-ink">{util.label}</span>
              <span className="truncate text-[12px] text-ink-muted">{util.subtitle}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

function BestMatchRow(props: {
  readonly hit: NonNullable<GlobalSearchResponse["bestMatch"]>;
  readonly correctedQuery: string | undefined;
  readonly active: boolean;
  readonly onHover: () => void;
  readonly onSelect: () => void;
}) {
  const { hit } = props;
  return (
    <div>
      <div className="px-5 pt-2.5 pb-1 text-[11.5px] font-medium text-ink-muted">
        {props.correctedQuery === undefined
          ? "Best match"
          : `Results for “${props.correctedQuery}”`}
      </div>
      <button
        type="button"
        data-palette-active={props.active ? "true" : undefined}
        onMouseMove={props.onHover}
        onClick={props.onSelect}
        className={`${ITEM_CLASS} ${props.active ? "bg-surface-selected" : ""}`}
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <PaletteItemIcon
            kind={hit.kind}
            initials={hit.initials}
            tint={hit.tint}
            avatarUrl={hit.avatarUrl}
            senderEmail={hit.senderEmail}
            app={chatAppOf(hit.source)}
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

function RelatedHitsGroup(
  props: PaletteGroupProps & {
    readonly hits: GlobalSearchResponse["related"];
  },
) {
  if (props.hits.length === 0) return null;
  return (
    <div>
      <div className="px-5 pt-2.5 pb-1 text-[11.5px] font-medium text-ink-muted">Related</div>
      {props.hits.map((hit, i) => {
        const idx = props.startIdx + i;
        const isChat = chatAppOf(hit.source) !== undefined;
        const titleClass = `${isChat ? "max-w-[45%]" : "max-w-[55%]"} shrink-0 truncate font-semibold text-ink`;
        return (
          <button
            key={hit.id}
            type="button"
            data-palette-active={props.activeIndex === idx ? "true" : undefined}
            onMouseMove={() => props.onHoverIndex(idx)}
            onClick={() => props.onRunIndex(idx)}
            className={`${ITEM_CLASS} ${props.activeIndex === idx ? "bg-surface-selected" : ""}`}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <PaletteItemIcon
                kind={hit.kind}
                initials={hit.initials}
                tint={hit.tint}
                avatarUrl={hit.avatarUrl}
                senderEmail={hit.senderEmail}
                app={chatAppOf(hit.source)}
              />
              <span className={titleClass}>{hit.title}</span>
              {isChat && (
                <span className="max-w-[35%] shrink-0 truncate text-[12.5px] text-ink-secondary">
                  {hit.subtitle}
                </span>
              )}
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

function ChannelsGroup(
  props: PaletteGroupProps & {
    readonly channels: GlobalSearchResponse["channels"];
  },
) {
  if (props.channels.length === 0) return null;
  return (
    <div>
      <div className="px-5 pt-2.5 pb-1 text-[11.5px] font-medium text-ink-muted">Channels</div>
      {props.channels.map((ch, i) => {
        const idx = props.startIdx + i;
        return (
          <button
            key={ch.id}
            type="button"
            data-palette-active={props.activeIndex === idx ? "true" : undefined}
            onMouseMove={() => props.onHoverIndex(idx)}
            onClick={() => props.onRunIndex(idx)}
            className={`${ITEM_CLASS} ${props.activeIndex === idx ? "bg-surface-selected" : ""}`}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <ChannelEmblem app={ch.source} size="sm" />
              <span className="truncate font-medium text-ink">{ch.name}</span>
              <span className="sr-only">channel</span>
              <span className="truncate text-[12px] text-ink-muted">{ch.workspaceName}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

function AttachmentsGroup(
  props: PaletteGroupProps & {
    readonly attachments: GlobalSearchResponse["attachments"];
  },
) {
  if (props.attachments.length === 0) return null;
  return (
    <div>
      <div className="px-5 pt-2.5 pb-1 text-[11.5px] font-medium text-ink-muted">Attachments</div>
      {props.attachments.map((att, i) => {
        const idx = props.startIdx + i;
        return (
          <button
            key={att.id}
            type="button"
            data-palette-active={props.activeIndex === idx ? "true" : undefined}
            onMouseMove={() => props.onHoverIndex(idx)}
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
  );
}

/** Renders live FTS5 + fuzzy search hits and matched app utilities without modal collapse. */
export function CommandPaletteHits(props: {
  readonly query: string;
  /** The query `result` answers, the previous one while the next is still being searched. */
  readonly searchedQuery: string;
  readonly loading: boolean;
  readonly error: boolean;
  readonly result: GlobalSearchResponse | null;
  readonly utilities: PaletteUtilityMatches;
  readonly activeIndex: number;
  readonly onHoverIndex: (idx: number) => void;
  readonly flatActions: ReadonlyArray<PaletteActionEntry>;
}) {
  if (props.error && props.flatActions.length === 0) {
    return <CommandPaletteNote text="Search unavailable right now." />;
  }
  if (props.flatActions.length === 0) {
    const hadNoMatches = props.result !== null && !hasPaletteUtility(props.searchedQuery);
    const isWaiting = props.loading && !hadNoMatches;
    const text = isWaiting
      ? `Searching “${props.query}”…`
      : `No matches for “${props.searchedQuery}”`;
    return <CommandPaletteNote text={text} isWaiting={isWaiting} />;
  }

  const { result, utilities } = props;
  const offsets = computePaletteOffsets(result, utilities);
  const runAt = (idx: number) => props.flatActions[idx]?.run();
  return (
    <div>
      <UtilityGroup
        utilities={utilities.named}
        startIdx={0}
        activeIndex={props.activeIndex}
        onHoverIndex={props.onHoverIndex}
        onRunIndex={runAt}
      />
      {result?.bestMatch !== undefined && (
        <BestMatchRow
          hit={result.bestMatch}
          correctedQuery={result.correctedQuery}
          active={props.activeIndex === offsets.bestIdx}
          onHover={() => props.onHoverIndex(offsets.bestIdx)}
          onSelect={() => runAt(offsets.bestIdx)}
        />
      )}
      {result !== null && (
        <>
          <ChannelsGroup
            channels={result.channels}
            startIdx={offsets.channelsStart}
            activeIndex={props.activeIndex}
            onHoverIndex={props.onHoverIndex}
            onRunIndex={runAt}
          />
          <RelatedHitsGroup
            hits={result.related}
            startIdx={offsets.relatedStart}
            activeIndex={props.activeIndex}
            onHoverIndex={props.onHoverIndex}
            onRunIndex={runAt}
          />
          <AttachmentsGroup
            attachments={result.attachments}
            startIdx={offsets.attachmentsStart}
            activeIndex={props.activeIndex}
            onHoverIndex={props.onHoverIndex}
            onRunIndex={runAt}
          />
        </>
      )}
      <UtilityGroup
        utilities={utilities.related}
        startIdx={offsets.relatedUtilitiesStart}
        activeIndex={props.activeIndex}
        onHoverIndex={props.onHoverIndex}
        onRunIndex={runAt}
      />
      <div className="mt-1 border-t border-hairline pt-1">
        <button
          type="button"
          data-palette-active={props.activeIndex === offsets.composeIdx ? "true" : undefined}
          onMouseMove={() => props.onHoverIndex(offsets.composeIdx)}
          onClick={() => runAt(offsets.composeIdx)}
          className={`${ITEM_CLASS} ${props.activeIndex === offsets.composeIdx ? "bg-surface-selected" : ""}`}
        >
          <span className="flex min-w-0 items-center gap-2.5">
            <SquarePen size={14} className="shrink-0 text-ink-secondary" />
            <span className="font-medium text-ink">New email</span>
          </span>
        </button>
      </div>
    </div>
  );
}
