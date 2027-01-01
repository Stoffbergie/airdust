import type { SearchResultView } from "@airdust/contracts";

import { AvatarBadge } from "../../ui/icons/avatar-badge.tsx";
import { type AvatarApp, chatAppOf } from "../../ui/icons/avatar-marks.tsx";
import { ChannelEmblem } from "../../ui/icons/channel-emblem.tsx";
import { ChatAvatar } from "../../ui/icons/chat-avatar.tsx";
import { Icon } from "../../ui/icons/icon.tsx";
import { SourceBrandIcon } from "../../ui/icons/source-brand-icon.tsx";
import type { ChatChannel, DirectMessageThread } from "../../workspace/workspaceTypes.ts";
import { parseDateKey, toDateKey } from "../calendar/times/calendarDates.ts";
import type { SearchClock } from "./resultTime.ts";

const PICTURE_SIZE = { sm: 24, md: 28 };
type PictureSize = keyof typeof PICTURE_SIZE;

function EventDayIcon(props: {
  readonly atMs: number;
  readonly useUtc: boolean;
  readonly size: PictureSize;
}) {
  const { day, monthShort } = parseDateKey(toDateKey(props.atMs, props.useUtc));
  return (
    <SourceBrandIcon
      kind="calendar"
      size={PICTURE_SIZE[props.size]}
      dayNum={String(day)}
      monthLabel={monthShort.toUpperCase()}
    />
  );
}

function findApp({ kind, source }: SearchResultView): AvatarApp | undefined {
  return kind === "mail" && source === "mail" ? "mail" : chatAppOf(source);
}

/** The picture before a result: its day, its app, or the person or chat it is from. */
export function SearchResultPicture(props: {
  readonly result: SearchResultView;
  /** The conversation, when the result is a whole one. */
  readonly chat: ChatChannel | DirectMessageThread | undefined;
  readonly clock: SearchClock;
  readonly size?: PictureSize;
}) {
  const { result, chat, clock, size = "sm" } = props;
  if (result.kind === "event") {
    return <EventDayIcon atMs={result.atMs ?? clock.nowMs} useUtc={clock.useUtc} size={size} />;
  }
  if (result.kind === "note") return <SourceBrandIcon kind="notes" size={PICTURE_SIZE[size]} />;
  if (result.kind === "reminder")
    return <SourceBrandIcon kind="reminders" size={PICTURE_SIZE[size]} />;
  if (result.kind === "file") {
    return (
      <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center text-ink-muted">
        <Icon name="file" size="large" />
      </span>
    );
  }
  if (chat !== undefined) return <ChatAvatar chat={chat} size={size} />;
  const app = findApp(result);
  if (result.isInChannel === true) return <ChannelEmblem app={app} size={size} />;
  return (
    <AvatarBadge
      initials={result.initials ?? ""}
      tint={result.tint}
      avatarUrl={result.avatarUrl}
      senderEmail={result.email}
      app={app}
      size={size}
    />
  );
}
