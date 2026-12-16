import { Listbox, ListboxGroup, ListboxGroupLabel, ListboxItem } from "@ui-sdk/react/listbox";
import { Flag, Pencil, X } from "lucide-react";

import type { InboxGroup, InboxItem, RsvpStatus } from "../lib/workspaceTypes.ts";
import { ListHeaderBar } from "./ListHeaderBar.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { OverlapCue } from "./ui/overlap-cue.tsx";

interface InboxFeedPaneProps {
  readonly items: ReadonlyArray<InboxItem>;
  readonly selectedId: string | null;
  readonly rsvpById: Readonly<Record<string, RsvpStatus>>;
  readonly accountFilter?: string | null | undefined;
  readonly onClearFilter?: (() => void) | undefined;
  readonly onSelectItem: (id: string) => void;
  readonly onOpenSearch: () => void;
  readonly onOpenCompose: () => void;
}

const GROUP_ORDER: ReadonlyArray<InboxGroup> = ["Today", "Yesterday", "Mon 7 Dec"];

function resolveRowSubtitle(item: InboxItem, rsvp: RsvpStatus | undefined): string {
  if (item.id === "invite-arch" && rsvp === "proposed") {
    return "10:00 – 10:45 (proposed) · Joris Verhoeven";
  }
  if (item.id === "invite-arch" && rsvp === "declined") {
    return "Declined · Joris Verhoeven";
  }
  return item.title;
}

function resolveRowCue(item: InboxItem, rsvp: RsvpStatus | undefined): string | undefined {
  if (item.id === "invite-arch" && (rsvp === "proposed" || rsvp === "declined")) {
    return undefined;
  }
  return item.cue;
}

function InboxFeedRow({
  item,
  rsvp,
}: {
  readonly item: InboxItem;
  readonly rsvp: RsvpStatus | undefined;
}) {
  const subtitle = resolveRowSubtitle(item, rsvp);
  const cue = resolveRowCue(item, rsvp);
  const calDay = item.id === "invite-board" ? "16" : "15";

  return (
    <ListboxItem
      value={item.id}
      className="airdust-row flex h-[52px] w-full cursor-pointer items-center gap-2.5 rounded-[8px] px-2.5 text-left outline-none data-[selected]:bg-surface-selected"
    >
      <AvatarBadge
        kind={item.kind}
        initials={item.initials}
        tint={item.tint}
        avatarUrl={item.avatarUrl}
        channelId={item.channelId}
        calendarDay={calDay}
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <span
            className={`truncate text-[13.5px] leading-[18px] text-ink ${
              item.unread ? "font-semibold" : "font-normal"
            }`}
          >
            {item.sender}
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 text-[11.5px] text-ink-muted tabular-nums">
            {item.flagged && (
              <Flag
                size={10}
                strokeWidth={2.2}
                aria-hidden="true"
                className="fill-flag text-flag"
              />
            )}
            {item.kind === "agent" && (
              <Pencil size={10} strokeWidth={2} aria-hidden="true" className="text-ink-muted" />
            )}
            <span>{item.time}</span>
          </span>
        </div>
        <div className="mt-0.5 flex items-center justify-between gap-2">
          <span className="truncate text-[12.5px] leading-[17px] text-ink-secondary">
            {subtitle}
          </span>
          {cue !== undefined && <OverlapCue label={cue} compact />}
        </div>
      </div>
    </ListboxItem>
  );
}

export function InboxFeedPane({
  items,
  selectedId,
  rsvpById,
  accountFilter = null,
  onClearFilter,
  onSelectItem,
  onOpenSearch,
  onOpenCompose,
}: InboxFeedPaneProps) {
  return (
    <section className="airdust-sheet-list flex min-w-0 flex-col overflow-hidden">
      <ListHeaderBar
        title="Inbox"
        count={items.length > 0 ? items.length : undefined}
        onOpenSearch={onOpenSearch}
        onOpenCompose={onOpenCompose}
      />

      {accountFilter !== null && (
        <div className="flex items-center justify-between border-b border-hairline bg-surface-subtle px-3.5 py-1.5 text-[12px] text-ink-secondary">
          <span className="truncate">Filtered to {accountFilter}</span>
          <button
            type="button"
            onClick={onClearFilter}
            aria-label="Clear account filter"
            className="inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded-[5px] text-ink-muted hover:bg-surface-selected hover:text-ink"
          >
            <X size={12} strokeWidth={2.2} />
          </button>
        </div>
      )}

      {items.length === 0 ? (
        <div className="flex flex-1 flex-col items-start gap-2 px-4 py-4 text-[12.5px] text-ink-muted">
          <span>
            {accountFilter !== null ? `Nothing waiting in ${accountFilter}` : "Nothing waiting"}
          </span>
          {accountFilter !== null && (
            <button
              type="button"
              onClick={onClearFilter}
              className="cursor-pointer font-semibold text-ink hover:underline"
            >
              Show all accounts
            </button>
          )}
        </div>
      ) : (
        <Listbox
          aria-label="Inbox messages"
          activation="automatic"
          value={selectedId}
          onValueChange={(next) => {
            if (next !== null) {
              onSelectItem(next);
            }
          }}
          className="flex flex-1 flex-col gap-0.5 overflow-y-auto px-2 py-2 outline-none"
        >
          {GROUP_ORDER.map((group) => {
            const groupItems = items.filter((item) => item.group === group);
            if (groupItems.length === 0) {
              return null;
            }
            return (
              <ListboxGroup key={group} className={group === "Today" ? "" : "mt-3"}>
                <ListboxGroupLabel className="px-2.5 pb-1 text-[11.5px] font-medium text-ink-muted">
                  {group}
                </ListboxGroupLabel>
                <div className="flex flex-col gap-0.5">
                  {groupItems.map((item) => (
                    <InboxFeedRow key={item.id} item={item} rsvp={rsvpById[item.id]} />
                  ))}
                </div>
              </ListboxGroup>
            );
          })}
        </Listbox>
      )}
    </section>
  );
}
