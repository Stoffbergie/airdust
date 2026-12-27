import { File } from "lucide-react";
import { type ReactNode, useState } from "react";

import type { ShownCalendars } from "../lib/calendarColors.ts";
import { formatHourOfDay } from "../lib/meetingTimes.ts";
import { toFileUrl } from "../lib/messageFiles.ts";
import { splitLead } from "../lib/splitLead.ts";
import type { HoverPeekView, InboxItem } from "../lib/workspaceTypes.ts";
import { PeekDay } from "./PeekDay.tsx";
import { FileName } from "./ui/file-name.tsx";

type PeekOf<TKind extends HoverPeekView["kind"]> = Extract<HoverPeekView, { readonly kind: TKind }>;
type PeekAttachmentFile = NonNullable<PeekOf<"mail">["file"]>;

function PeekFileRow({ file }: { readonly file: PeekAttachmentFile }) {
  return (
    <p className="mt-[11px] flex min-w-0 items-center gap-[7px] text-[12px] leading-[17px] text-ink-muted">
      <File size={13} aria-hidden="true" className="shrink-0" />
      <FileName name={file.name} className="font-medium text-ink" />
      {file.sizeLabel !== undefined && <span className="shrink-0">{file.sizeLabel}</span>}
    </p>
  );
}

function PeekFilePreview({ file }: { readonly file: PeekAttachmentFile }) {
  const { image } = file;
  const key = image === undefined ? "" : `${image.itemId}:${image.partId}`;
  const [load, setLoad] = useState<{
    readonly key: string;
    readonly state: "initial" | "whole" | "failed";
  }>({ key, state: "initial" });
  if (image === undefined) return <PeekFileRow file={file} />;
  const state = load.key === key ? load.state : "initial";
  if (state === "failed") return <PeekFileRow file={file} />;
  const useWhole = state === "whole" || image.hasPreview !== true;
  const src = toFileUrl(image.itemId, image.partId, useWhole ? "whole" : "preview");
  const handleError = () => {
    if (!useWhole && image.isDownloaded) {
      setLoad({ key, state: "whole" });
      return;
    }
    setLoad({ key, state: "failed" });
  };
  return (
    <div className="mt-2.5 overflow-hidden rounded-[10px] bg-ink/6">
      <img
        src={src}
        alt={file.name}
        loading="lazy"
        decoding="async"
        onError={handleError}
        className="max-h-[168px] w-full object-cover"
      />
    </div>
  );
}

function PeekText(props: {
  readonly lead: string;
  readonly isWarning?: boolean;
  readonly body?: string;
  readonly file?: PeekOf<"mail">["file"];
  readonly quiet?: ReactNode;
  readonly children?: ReactNode;
}) {
  const { lead, body = "", file, quiet, isWarning = false } = props;
  return (
    <div className="[overflow-wrap:anywhere]">
      <p
        className={`line-clamp-3 text-[17px] leading-[23px] font-[650] tracking-[-0.015em] text-balance ${
          isWarning ? "text-[var(--overlap)]" : "text-ink"
        }`}
      >
        {lead}
      </p>
      {props.children}
      {body !== "" && (
        <p className="mt-1.5 line-clamp-4 text-[13.5px] leading-5 text-pretty text-ink-secondary">
          {body}
        </p>
      )}
      {file !== undefined && <PeekFilePreview file={file} />}
      {quiet !== undefined && (
        <p className="mt-2.5 truncate text-[12px] leading-[17px] text-ink-muted">{quiet}</p>
      )}
    </div>
  );
}

function count(amount: number, word: string): string | undefined {
  if (amount === 0) return undefined;
  return `${String(amount)} ${word}`;
}

function ChannelPeek({ peek }: { readonly peek: PeekOf<"channel"> }) {
  const { lead, rest } = splitLead(peek.title, peek.text);
  const facts = [
    peek.author,
    count(peek.replyCount, peek.replyCount === 1 ? "reply" : "replies"),
    count(peek.unreadCount, "unread"),
  ].filter((fact) => fact !== undefined);
  return <PeekText lead={lead} body={rest} file={peek.file} quiet={facts.join(" · ")} />;
}

function DraftPeek({ peek }: { readonly peek: PeekOf<"agent"> }) {
  const { openClaimCount, recipients, blockedReason } = peek;
  const claims = `${String(openClaimCount)} claim${openClaimCount === 1 ? "" : "s"} to check first`;
  const lead = blockedReason ?? (openClaimCount === 0 ? "Ready to approve" : claims);
  return (
    <PeekText
      lead={lead}
      isWarning={blockedReason !== undefined}
      body={peek.text}
      quiet={recipients.length === 0 ? undefined : `To ${recipients.join(", ")}`}
    />
  );
}

function ReminderPeek({ peek }: { readonly peek: PeekOf<"reminder"> }) {
  const { title, note, listName, dueLabel } = peek;
  if (dueLabel === undefined) return <PeekText lead={title} body={note} quiet={listName} />;
  return (
    <PeekText lead={dueLabel} body={note} quiet={listName}>
      <p className="mt-1.5 text-[13.5px] leading-5 font-medium text-ink">{title}</p>
    </PeekText>
  );
}

function InvitePeek(props: {
  readonly peek: PeekOf<"calendar">;
  readonly calendars: ShownCalendars;
}) {
  const { peek } = props;
  const { title, timeRange, span, clash, freeSlot, isDeclined } = peek;
  if (isDeclined) return <PeekText lead="You can’t make it" body={`${title}, ${timeRange}`} />;
  const clashLead =
    clash === undefined ? undefined : `Overlaps ${clash.title} by ${String(clash.minutes)} min`;
  if (span === undefined) {
    return clashLead === undefined ? (
      <PeekText lead={title} body={timeRange} />
    ) : (
      <PeekText lead={clashLead} isWarning body={title} quiet={timeRange} />
    );
  }
  const freeUntil = freeSlot && freeSlot.startHour + freeSlot.durationMinutes / 60;
  return (
    <PeekText
      lead={clashLead ?? "You’re free then"}
      isWarning={clash !== undefined}
      quiet={timeRange}
    >
      <PeekDay peek={peek} span={span} calendars={props.calendars} />
      {freeSlot !== undefined && freeUntil !== undefined && (
        <p className="text-[13.5px] leading-5 text-ink-secondary">
          <strong className="font-semibold text-ink">
            {formatHourOfDay(freeSlot.startHour)} – {formatHourOfDay(freeUntil)}
          </strong>{" "}
          is still free
        </p>
      )}
    </PeekText>
  );
}

/** What a row says when the pointer rests on it: the one thing to know first, then a little more. */
export function InboxHoverPeekContent(props: {
  readonly item: InboxItem;
  /** Not set when the row itself is all there is to show. */
  readonly peek: HoverPeekView | undefined;
  readonly calendars: ShownCalendars;
}) {
  const { item, peek } = props;
  switch (peek?.kind) {
    case "channel":
      return <ChannelPeek peek={peek} />;
    case "agent":
      return <DraftPeek peek={peek} />;
    case "reminder":
      return <ReminderPeek peek={peek} />;
    case "calendar":
      return <InvitePeek peek={peek} calendars={props.calendars} />;
    case "mail":
    case undefined: {
      const { title, text } = peek ?? { title: item.title, text: item.snippet };
      const { lead, rest } = splitLead(title, text);
      return <PeekText lead={lead} body={rest} file={peek?.file} />;
    }
  }
}
