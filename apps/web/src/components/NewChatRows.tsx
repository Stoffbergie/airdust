import { Check } from "lucide-react";

import { describeNewChatPresence } from "../lib/newChatDirectory.ts";
import type { NewChatChoice } from "../lib/newChatInput.ts";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { ChannelEmblem } from "./ui/channel-emblem.tsx";

function scrollActiveIntoView(element: HTMLElement | null): void {
  element?.scrollIntoView({ block: "nearest" });
}

function RowEmblem({ choice }: { readonly choice: NewChatChoice }) {
  if (choice.kind === "channel") {
    return <ChannelEmblem app={choice.channel.source} size="sm" />;
  }
  const { person } = choice;
  return (
    <AvatarBadge
      initials={person.initials}
      tint={person.tint}
      avatarUrl={person.avatarUrl}
      presence={person.presence}
      size="sm"
    />
  );
}

function describeChannelMeta(
  channel: Extract<NewChatChoice, { readonly kind: "channel" }>["channel"],
  isDuplicateName: boolean,
): string {
  const count =
    channel.memberCount > 0
      ? `${String(channel.memberCount)} ${channel.memberCount === 1 ? "person" : "people"}`
      : "";
  if (isDuplicateName || count.length === 0) {
    return count.length > 0 ? `${channel.workspaceName} · ${count}` : channel.workspaceName;
  }
  return count;
}

/** Scrollable list of people and channels inside the New chat dialog. */
export function NewChatRows(props: {
  readonly listId: string;
  readonly choices: ReadonlyArray<NewChatChoice>;
  readonly pickedKeys: ReadonlySet<string>;
  readonly activeIndex: number;
  readonly hasFilter: boolean;
  readonly onHoverIndex: (index: number) => void;
  readonly onToggle: (choice: NewChatChoice) => void;
}) {
  const channelCounts = new Map<string, number>();
  for (const choice of props.choices) {
    if (choice.kind !== "channel") continue;
    const key = choice.channel.name.trim().toLowerCase();
    channelCounts.set(key, (channelCounts.get(key) ?? 0) + 1);
  }
  return (
    <div
      id={props.listId}
      role="listbox"
      aria-multiselectable="true"
      aria-label="People and channels"
      className="-mx-2.5 flex min-h-0 flex-1 flex-col overflow-y-auto px-0"
    >
      {props.choices.map((choice, index) => {
        const isChecked = props.pickedKeys.has(choice.key);
        const isHighlighted = index === props.activeIndex || (!props.hasFilter && isChecked);
        const label = choice.kind === "person" ? choice.person.name : choice.channel.name;
        const isDuplicateChannel =
          choice.kind === "channel" &&
          (channelCounts.get(choice.channel.name.trim().toLowerCase()) ?? 0) > 1;
        const meta =
          choice.kind === "person"
            ? describeNewChatPresence(choice.person)
            : describeChannelMeta(choice.channel, isDuplicateChannel);
        return (
          <button
            key={choice.key}
            id={`${props.listId}-${String(index)}`}
            ref={index === props.activeIndex ? scrollActiveIntoView : undefined}
            type="button"
            role="option"
            tabIndex={-1}
            aria-selected={isChecked}
            onMouseEnter={() => {
              if (props.pickedKeys.size === 0 && index !== props.activeIndex) {
                props.onHoverIndex(index);
              }
            }}
            onClick={() => props.onToggle(choice)}
            className={`flex min-h-[44px] w-full shrink-0 cursor-pointer items-center gap-3 rounded-[10px] px-2.5 py-1 text-left text-[14px] leading-5 transition-colors hover:bg-[color-mix(in_oklab,var(--ink)_5%,transparent)] ${
              isHighlighted
                ? "bg-[color-mix(in_oklab,var(--ink)_5%,transparent)] [--avatar-ground:var(--surface-selected)]"
                : "[--avatar-ground:var(--sheet-canvas)]"
            } ${isChecked ? "font-semibold" : "font-medium"}`}
          >
            <RowEmblem choice={choice} />
            <span className="min-w-0 flex-1 truncate text-ink">{label}</span>
            {isChecked ? (
              <Check size={15} strokeWidth={2.4} className="shrink-0 text-ink" aria-hidden="true" />
            ) : (
              <span className="shrink-0 text-[13px] font-normal text-ink-muted tabular-nums">
                {meta}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
