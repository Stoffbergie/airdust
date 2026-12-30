import { X } from "lucide-react";
import { useRef } from "react";

import {
  type HeaderLevel,
  holdNotice,
  runNoticeAction,
  endTold,
  useHeaderNotice,
} from "../../lib/headerNotices.ts";
import { ActionButton } from "./action-button.tsx";

/**
 * What just happened, in plain words beside the buttons of a header. It is always there, so that a
 * screen reader hears the words when they come.
 */
export function HeaderWords(props: {
  readonly level?: HeaderLevel | undefined;
  /** What the header is about, such as the id of the open conversation. */
  readonly page: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const notice = useHeaderNotice(props.level ?? "page", props.page, ref);
  const words = notice && [notice.text, notice.description].filter(Boolean).join(". ");
  return (
    <div
      ref={ref}
      role="status"
      data-header-words
      data-level={props.level}
      data-said={notice === undefined ? undefined : ""}
      className={
        notice === undefined
          ? "sr-only"
          : "airdust-notice-enter flex min-w-0 flex-auto items-center justify-end gap-1.5 pl-3"
      }
      onPointerEnter={() => holdNotice(notice?.id)}
      onPointerLeave={({ currentTarget }) => {
        if (!currentTarget.contains(document.activeElement)) holdNotice(undefined);
      }}
      onFocus={() => holdNotice(notice?.id)}
      onBlur={({ currentTarget }) => {
        if (!currentTarget.matches(":hover")) holdNotice(undefined);
      }}
      onMouseDown={(event) => event.preventDefault()}
    >
      {notice !== undefined && (
        <>
          <span
            title={words}
            className={`line-clamp-3 min-w-0 text-[13px] leading-[16px] font-normal tracking-normal [overflow-wrap:anywhere] ${
              notice.isError === true ? "text-danger" : "text-ink-muted"
            }`}
          >
            {words}
          </span>
          {notice.action !== undefined && (
            <ActionButton
              tone="soft"
              size="sm"
              className="shrink-0"
              onClick={() => void runNoticeAction(notice)}
            >
              {notice.action.label}
            </ActionButton>
          )}
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => endTold(notice.id)}
            className="airdust-press inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-[var(--toolbar-icon)] hover:bg-soft hover:text-ink"
          >
            <X size={14} strokeWidth={1.9} aria-hidden="true" />
          </button>
        </>
      )}
    </div>
  );
}
