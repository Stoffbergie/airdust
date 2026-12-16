import { Listbox, ListboxGroup, ListboxGroupLabel, ListboxItem } from "@ui-sdk/react/listbox";
import { Flag } from "lucide-react";

import type { InboxGroup, InboxItem } from "../lib/workspaceTypes.ts";
import { ListHeaderBar } from "./ListHeaderBar.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";

interface InboxFeedPaneProps {
  readonly items: ReadonlyArray<InboxItem>;
  readonly selectedId: string | null;
  readonly onSelectItem: (id: string) => void;
  readonly onOpenSearch: () => void;
  readonly onOpenCompose: () => void;
}

const GROUP_ORDER: ReadonlyArray<InboxGroup> = ["Today", "Yesterday", "Mon 7 Dec"];

function InboxFeedRow({
  item,
  isSelected,
}: {
  readonly item: InboxItem;
  readonly isSelected: boolean;
}) {
  return (
    <ListboxItem
      value={item.id}
      className="airdust-row flex h-[50px] w-full cursor-pointer items-center gap-2.5 rounded-[7px] px-2.5 text-left outline-none data-[selected]:bg-surface-selected"
    >
      <AvatarBadge
        kind={item.kind}
        initials={item.initials}
        tint={item.tint}
        selected={isSelected}
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <span
            className={`truncate text-[13px] leading-4 text-ink ${
              item.unread ? "font-semibold" : "font-normal"
            }`}
          >
            {item.sender}
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-ink-muted tabular-nums">
            {item.flagged && (
              <Flag
                size={10}
                strokeWidth={2.2}
                aria-hidden="true"
                className="fill-flag text-flag"
              />
            )}
            <span>{item.time}</span>
          </span>
        </div>
        <div className="mt-0.5 flex items-center justify-between gap-2">
          <span className="truncate text-[12px] leading-4 text-ink-secondary">{item.title}</span>
          {item.cue !== undefined && (
            <span className="shrink-0 text-[11px] font-semibold text-danger">{item.cue}</span>
          )}
        </div>
      </div>
    </ListboxItem>
  );
}

export function InboxFeedPane({
  items,
  selectedId,
  onSelectItem,
  onOpenSearch,
  onOpenCompose,
}: InboxFeedPaneProps) {
  return (
    <section className="airdust-sheet-list flex min-w-0 flex-col overflow-hidden rounded-[14px]">
      <ListHeaderBar
        title="Inbox"
        count={items.length > 0 ? items.length : undefined}
        onOpenSearch={onOpenSearch}
        onOpenCompose={onOpenCompose}
      />

      {items.length === 0 ? (
        <div className="flex-1 px-[18px] py-3 text-[12px] text-ink-muted">Nothing waiting</div>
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
          className="flex flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-2 outline-none"
        >
          {GROUP_ORDER.map((group) => {
            const groupItems = items.filter((item) => item.group === group);
            if (groupItems.length === 0) {
              return null;
            }
            return (
              <ListboxGroup key={group} className={group === "Today" ? "" : "mt-2.5"}>
                <ListboxGroupLabel className="px-3 pb-1 text-[11.5px] font-medium text-ink-muted">
                  {group}
                </ListboxGroupLabel>
                <div className="flex flex-col gap-0.5">
                  {groupItems.map((item) => (
                    <InboxFeedRow key={item.id} item={item} isSelected={item.id === selectedId} />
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
