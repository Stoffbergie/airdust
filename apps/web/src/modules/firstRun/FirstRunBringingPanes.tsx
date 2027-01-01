import type { CSSProperties } from "react";

import { AvatarBadge } from "../../ui/icons/avatar-badge.tsx";
import { Icon } from "../../ui/icons/icon.tsx";
import { SourceBrandIcon } from "../../ui/icons/source-brand-icon.tsx";
import type { FirstRunFeedRow, FirstRunSyncRow } from "./firstRunSync.ts";

function isWarningStatus(status: FirstRunSyncRow["status"]): boolean {
  return status === "needs_sign_in" || status === "problem" || status === "offline";
}

function SyncStatusRing({ row }: { readonly row: FirstRunSyncRow }) {
  if (isWarningStatus(row.status)) {
    return (
      <span className="first-run-warn h-[26px] w-[26px]">
        <Icon name="alert-circle" size="fit" />
      </span>
    );
  }
  const isDone = row.status === "done";
  const pct = Math.min(92, Math.round((row.ringShare ?? row.ratio) * 100));
  const offset = isDone ? 0 : Math.round(72 - (72 * pct) / 100);
  return (
    <span
      className={`first-run-ring ${isDone ? "is-ok" : ""}`}
      style={{ "--offset": offset } as CSSProperties}
      aria-hidden="true"
    >
      <svg width="26" height="26" viewBox="0 0 26 26">
        <circle cx="13" cy="13" r="11.5" />
        <circle cx="13" cy="13" r="11.5" />
      </svg>
      <Icon name="check" size="small" />
    </span>
  );
}

function SyncFeedPane({ feed }: { readonly feed: ReadonlyArray<FirstRunFeedRow> }) {
  return (
    <div
      className="first-run-pane first-run-feed first-run-enter"
      style={{ "--delay": "0.08s" } as CSSProperties}
    >
      {feed.length === 0 ? (
        <div className="first-run-feed-empty">Waiting for your first messages to arrive…</div>
      ) : (
        feed.slice(0, 6).map((item) => (
          <div key={item.id} className="first-run-feed-row">
            <span className="first-run-feed-pic">
              <AvatarBadge
                kind={item.kind}
                initials={item.initials}
                tint={item.tint}
                avatarUrl={item.avatarUrl}
                senderEmail={item.senderEmail}
                calendarDay={item.calendarDay}
                calendarMonth={item.calendarMonth}
                size="lg"
              />
            </span>
            <span className="first-run-feed-text">
              <b>{item.title}</b>
              <small>{item.subtitle}</small>
            </span>
            <time>{item.time}</time>
          </div>
        ))
      )}
    </div>
  );
}

function SyncSourcesPane(props: {
  readonly rows: ReadonlyArray<FirstRunSyncRow>;
  readonly calendarDay: string;
  readonly calendarMonth: string | undefined;
}) {
  return (
    <div
      className="first-run-pane first-run-src first-run-enter"
      style={{ "--delay": "0.16s" } as CSSProperties}
    >
      {props.rows.map((row) => (
        <div
          key={row.id}
          className={`first-run-src-line ${isWarningStatus(row.status) ? "is-bad" : ""}`}
        >
          <span className="first-run-src-icon">
            <SourceBrandIcon
              kind={row.id}
              size={40}
              dayNum={row.id === "calendar" ? props.calendarDay : undefined}
              monthLabel={row.id === "calendar" ? props.calendarMonth : undefined}
            />
          </span>
          <span className="first-run-src-meta">
            <b>{row.title}</b>
            <small>{row.countLabel}</small>
          </span>
          <SyncStatusRing row={row} />
        </div>
      ))}
    </div>
  );
}

/** Side-by-side arriving feed and per-app sync status panes on the first-run sync screen. */
export function FirstRunBringingPanes(props: {
  readonly feed: ReadonlyArray<FirstRunFeedRow>;
  readonly rows: ReadonlyArray<FirstRunSyncRow>;
  readonly calendarDay: string;
  readonly calendarMonth: string | undefined;
}) {
  return (
    <>
      <SyncFeedPane feed={props.feed} />
      <SyncSourcesPane
        rows={props.rows}

        calendarDay={props.calendarDay}
        calendarMonth={props.calendarMonth}
      />
    </>
  );
}
