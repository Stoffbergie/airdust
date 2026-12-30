// @effect-diagnostics globalDate:off
import { Check, Clock, Loader2 } from "lucide-react";
import { useEffect, useEffectEvent } from "react";

import type { AwayNewsView, OutboxItemView } from "@airdust/contracts";

import { formatSyncedTime } from "../lib/networkActions.ts";
import { describeOutboxReason } from "../lib/outboxLabels.ts";
import { useBackOnlineSummary, useDismissBackOnline } from "../lib/useBackOnlineSummary.ts";
import { BackOnlineHeldSection } from "./BackOnlineHeldSection.tsx";
import { HeaderWords } from "./ui/header-words.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

const MOVED_DATE_FMT = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
});

interface BackOnlineViewProps {
  readonly backSince: number | undefined;
  readonly isSyncing: boolean;
  readonly allowSend: boolean;
  readonly revision: number;
  readonly shortcutsDisabled?: boolean | undefined;
  readonly canOpenOutboxItem: (item: OutboxItemView) => boolean;
  readonly onEnableSend: () => void;
  readonly onEditReply: (item: OutboxItemView) => void;
  readonly onCancelOutbox: (item: OutboxItemView) => void;
  readonly onOpenOutboxItem: (item: OutboxItemView) => void;
  readonly onOpenInOutbox: (outboxId: string) => void;
  readonly onOpenNews: (entry: AwayNewsView) => void;
  readonly onOpenInbox: () => void;
}

function formatMovedWhen(startsAt: number): string {
  const time = formatSyncedTime(startsAt) ?? "";
  const date = MOVED_DATE_FMT.format(new Date(startsAt));
  return `${date}, ${time}`;
}

function describeNewsText(entry: AwayNewsView): string {
  if (entry.kind === "moved-event" && entry.startsAt !== undefined) {
    return `Moved to ${formatMovedWhen(entry.startsAt)}`;
  }
  if (entry.kind === "chat" && entry.count > 1) {
    return `${String(entry.count)} new messages`;
  }
  return entry.text;
}

function SentStatusIcon({ item }: { readonly item: OutboxItemView }) {
  if (item.state === "sent") {
    return (
      <span className="inline-flex w-5 shrink-0 justify-center">
        <Check size={17} strokeWidth={2.3} className="text-ok" aria-hidden="true" />
        <span className="sr-only">Sent</span>
      </span>
    );
  }
  if (item.state === "waiting") {
    const label = describeOutboxReason(item, false);
    return (
      <span
        className="inline-flex shrink-0 items-center gap-1 text-[12px] text-ink-muted"
        title={label}
      >
        <Clock size={14} strokeWidth={2} aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex w-5 shrink-0 justify-center">
      <Loader2
        size={16}
        strokeWidth={2}
        className="animate-spin text-ink-muted motion-reduce:animate-none"
        aria-hidden="true"
      />
      <span className="sr-only">Sending</span>
    </span>
  );
}

function NotSentSection(props: {
  readonly items: ReadonlyArray<OutboxItemView>;
  readonly onOpenInOutbox: (outboxId: string) => void;
}) {
  if (props.items.length === 0) return null;
  return (
    <section>
      <h3 className="mb-2 text-[13px] font-medium text-ink-muted">Not sent</h3>
      <div className="divide-y divide-hairline">
        {props.items.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => props.onOpenInOutbox(item.id)}
            className="-mx-2 flex w-[calc(100%+16px)] cursor-pointer items-center gap-3 rounded-[8px] px-2 py-3 text-left transition-colors hover:bg-surface-hover"
          >
            <SourceBrandIcon kind={item.source} size={20} />
            <span className="max-w-[180px] shrink-0 truncate text-[14px] font-semibold text-ink">
              {item.title || item.subject || "Message"}
            </span>
            <span className="min-w-0 flex-1 truncate text-[14px] text-ink-secondary">
              {item.text || item.fileNames.join(", ")}
            </span>
            <span className="inline-flex max-w-[200px] shrink-0 items-center gap-1.5 text-[12.5px] text-ink-muted">
              <span className="h-2 w-2 shrink-0 rounded-full bg-flag" aria-hidden="true" />
              <span className="truncate">{describeOutboxReason(item, false)}</span>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

function SentSection(props: {
  readonly sent: ReadonlyArray<OutboxItemView>;
  readonly canOpen: (item: OutboxItemView) => boolean;
  readonly onOpen: (item: OutboxItemView) => void;
}) {
  if (props.sent.length === 0) return null;
  return (
    <section>
      <h3 className="mb-2 text-[13px] font-medium text-ink-muted">Sent</h3>
      <div className="divide-y divide-hairline">
        {props.sent.map((item) => {
          const clickable = props.canOpen(item);
          const rowContent = (
            <>
              <SourceBrandIcon kind={item.source} size={20} />
              <span className="max-w-[180px] shrink-0 truncate text-[14px] font-semibold text-ink">
                {item.title || item.subject || "Message"}
              </span>
              <span className="min-w-0 flex-1 truncate text-[14px] text-ink-secondary">
                {item.text || item.fileNames.join(", ")}
              </span>
              <span className="shrink-0 text-[12.5px] text-ink-muted tabular-nums">
                {formatSyncedTime(item.writtenAt) ?? ""}
              </span>
            </>
          );
          return (
            <div key={item.id} className="flex items-center gap-3 py-2">
              {clickable ? (
                <button
                  type="button"
                  onClick={() => props.onOpen(item)}
                  className="-mx-2 flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-[8px] px-2 py-1 text-left transition-colors hover:bg-surface-hover"
                >
                  {rowContent}
                </button>
              ) : (
                <div className="flex min-w-0 flex-1 items-center gap-3 py-1">{rowContent}</div>
              )}
              <SentStatusIcon item={item} />
            </div>
          );
        })}
      </div>
    </section>
  );
}

function AwayNewsSection(props: {
  readonly news: ReadonlyArray<AwayNewsView>;
  readonly onOpen: (entry: AwayNewsView) => void;
}) {
  if (props.news.length === 0) return null;
  return (
    <section>
      <h3 className="mb-2 text-[13px] font-medium text-ink-muted">New while you were away</h3>
      <div className="divide-y divide-hairline">
        {props.news.map((entry) => (
          <button
            key={`${entry.kind}:${entry.id}`}
            type="button"
            onClick={() => props.onOpen(entry)}
            className="-mx-2 flex w-[calc(100%+16px)] cursor-pointer items-center gap-3 rounded-[8px] px-2 py-3 text-left transition-colors hover:bg-surface-hover"
          >
            <SourceBrandIcon kind={entry.source} size={20} />
            <span className="max-w-[180px] shrink-0 truncate text-[14px] font-semibold text-ink">
              {entry.title}
            </span>
            <span className="min-w-0 flex-1 truncate text-[14px] text-ink-secondary">
              {describeNewsText(entry)}
            </span>
            <span className="shrink-0 text-[12.5px] text-ink-muted tabular-nums">
              {formatSyncedTime(entry.at) ?? ""}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

/** Back online summary showing held replies, sent items, and new activity since reconnecting. */
export function BackOnlineView(props: BackOnlineViewProps) {
  const { backSince, isSyncing, revision, shortcutsDisabled = false, onOpenInbox } = props;
  const { state, retry } = useBackOnlineSummary(revision, backSince);
  const summary = state.data;
  const { dismissing, dismissToInbox } = useDismissBackOnline({
    isSyncing,
    summary,
    backSince,
    onOpenInbox,
  });

  const onEscape = useEffectEvent(() => {
    void dismissToInbox();
  });

  useEffect(() => {
    if (shortcutsDisabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.repeat || event.defaultPrevented) return;
      event.preventDefault();
      onEscape();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [shortcutsDisabled]);

  const hasContent =
    summary !== null &&
    (summary.held.length > 0 || summary.sent.length > 0 || summary.news.length > 0);
  const notSent =
    summary?.sent.filter((item) => item.state === "failed" || item.state === "uncertain") ?? [];
  const delivered =
    summary?.sent.filter((item) => item.state !== "failed" && item.state !== "uncertain") ?? [];
  const clockLabel = formatSyncedTime(summary?.backAt ?? backSince);

  return (
    <main className="col-span-2 flex min-h-0 min-w-0 flex-col overflow-hidden bg-[var(--sheet-canvas)]">
      <header className="flex h-[54px] shrink-0 items-center gap-3 border-b border-hairline px-8">
        <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-ink">Back online</h2>
        {clockLabel !== undefined && (
          <span className="text-[14px] text-ink-muted tabular-nums">{clockLabel}</span>
        )}
        <span className="flex-1" />
        <HeaderWords page="back-online" />
        <button
          type="button"
          disabled={dismissing}
          onClick={() => void dismissToInbox()}
          className="cursor-pointer rounded-[8px] px-2.5 py-1.5 text-[13.5px] font-semibold text-ink transition-colors hover:bg-surface-hover disabled:cursor-default disabled:opacity-50"
        >
          Open inbox
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[780px] flex-col gap-8 px-8 py-7">
          {state.status === "loading" && (
            <p className="py-12 text-center text-[14px] text-ink-muted">Loading…</p>
          )}
          {state.status === "error" && (
            <div className="flex flex-col items-center gap-3 py-12 text-center">
              <p className="text-[14px] text-ink-muted">Could not load what changed</p>
              <button
                type="button"
                onClick={retry}
                className="cursor-pointer rounded-[8px] bg-soft px-3 py-1.5 text-[13px] font-semibold text-ink transition-colors hover:bg-soft-strong"
              >
                Try again
              </button>
            </div>
          )}
          {state.status === "ready" && !hasContent && (
            <p className="py-12 text-center text-[14px] text-ink-muted">
              {isSyncing ? "Catching up…" : "Everything is up to date"}
            </p>
          )}
          {state.status === "ready" && hasContent && (
            <>
              <BackOnlineHeldSection
                held={summary.held}
                allowSend={props.allowSend}
                onEnableSend={props.onEnableSend}
                onEditReply={props.onEditReply}
                onCancelOutbox={props.onCancelOutbox}
              />
              <NotSentSection items={notSent} onOpenInOutbox={props.onOpenInOutbox} />
              <SentSection
                sent={delivered}
                canOpen={props.canOpenOutboxItem}
                onOpen={props.onOpenOutboxItem}
              />
              <AwayNewsSection news={summary.news} onOpen={props.onOpenNews} />
            </>
          )}
        </div>
      </div>
    </main>
  );
}
