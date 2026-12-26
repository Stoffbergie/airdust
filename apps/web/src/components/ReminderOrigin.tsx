import { ArrowUpRight, FileText } from "lucide-react";

import type { ReminderOriginView } from "@airdust/contracts";

import { formatSentTime, type ShownClock } from "../lib/reminderLabels.ts";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { FileName } from "./ui/file-name.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

function OriginFiles({ files }: { readonly files: ReminderOriginView["attachments"] }) {
  return files.map((file) => (
    <span key={file.id} className="mt-2 flex min-w-0 items-center gap-[9px] text-[14px] leading-5">
      <FileText
        size={17}
        strokeWidth={1.6}
        aria-hidden="true"
        className="shrink-0 text-ink-muted"
      />
      <FileName name={file.name} />
      <span className="shrink-0 text-[13px] text-ink-muted">{file.sizeLabel}</span>
    </span>
  ));
}

/** The message or note a reminder came from. A click goes there. */
export function ReminderOrigin({
  origin,
  clock,
  onOpen,
}: {
  readonly origin: ReminderOriginView;
  readonly clock: ShownClock;
  readonly onOpen: () => void;
}) {
  const { senderName, source } = origin;
  const hasSender = senderName.length > 0 && source !== "notes";
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group relative -mx-3 mt-6 block w-[calc(100%+24px)] cursor-pointer rounded-[12px] px-3 pt-3.5 pb-[13px] text-left before:absolute before:inset-x-3 before:top-0 before:h-px before:bg-hairline hover:bg-surface-hover hover:before:opacity-0"
    >
      <span className="mb-3.5 flex items-center gap-2 text-[13px] leading-[18px] font-medium text-ink-muted">
        <SourceBrandIcon
          kind={source === "whatsapp" || source === "safari" ? "other" : source}
          size={16}
        />
        <span className="truncate">{origin.placeName}</span>
        <ArrowUpRight
          size={15}
          strokeWidth={2}
          aria-hidden="true"
          className="ml-auto shrink-0 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
        />
      </span>
      <span className="flex items-start gap-3">
        {hasSender && (
          <AvatarBadge
            size="lg"
            initials={origin.initials}
            tint={origin.tint}
            avatarUrl={origin.avatarUrl}
            senderEmail={origin.senderEmail}
          />
        )}
        <span className="block min-w-0 flex-1">
          {hasSender && (
            <span className="mb-0.5 flex items-baseline gap-2">
              <span className="truncate text-[14.5px] leading-5 font-semibold text-ink">
                {senderName}
              </span>
              <span className="shrink-0 text-[12.5px] text-ink-muted tabular-nums">
                {formatSentTime(origin.sentAt, clock)}
              </span>
            </span>
          )}
          <span className="line-clamp-6 text-[15px] leading-6 text-pretty [overflow-wrap:anywhere] text-ink">
            {origin.text}
          </span>
          <OriginFiles files={origin.attachments} />
        </span>
      </span>
    </button>
  );
}
