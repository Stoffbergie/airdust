import { AvatarBadge } from "../../../ui/icons/avatar-badge.tsx";
import { chatAppOf } from "../../../ui/icons/avatar-marks.tsx";
import type { InboxItem } from "../../../workspace/workspaceTypes.ts";
import { formatMonthLabel } from "../inboxItems.ts";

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
