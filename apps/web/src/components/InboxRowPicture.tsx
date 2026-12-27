import { formatMonthLabel } from "../lib/inboxItems.ts";
import type { InboxItem } from "../lib/workspaceTypes.ts";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { chatAppOf } from "./ui/avatar-marks.tsx";

/** The picture of a row in the inbox: a person, or the day of an invite. */
export function InboxRowPicture({ item }: { readonly item: InboxItem }) {
  const calDay =
    item.calendarDayNum !== undefined ? String(item.calendarDayNum) : (item.calendarDay ?? "15");
  return (
    <AvatarBadge
      kind={item.kind}
      initials={item.initials}
      tint={item.tint}
      avatarUrl={item.avatarUrl}
      presence={item.presence}
      senderEmail={item.senderEmail}
      app={item.kind === "mail" ? "mail" : chatAppOf(item.source)}
      calendarDay={calDay}
      calendarMonth={formatMonthLabel(item.eventStartAt)}
    />
  );
}
