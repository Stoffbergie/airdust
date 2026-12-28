import { Check } from "lucide-react";
import { useMemo } from "react";

import { describeNamesake, describeNewChatPresence } from "../lib/newChatDirectory.ts";
import type { NewChatChoice } from "../lib/newChatInput.ts";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { ChannelEmblem } from "./ui/channel-emblem.tsx";
import { HoverGlide } from "./ui/hover-glide.tsx";

const ROW_GROUND = "bg-[color-mix(in_oklab,var(--ink)_5%,transparent)]";

/** The active row has the highlight of the list behind it, so only the others need a ground. */
function readGround(row: { readonly isActive: boolean; readonly isShaded: boolean }): string {
  if (row.isActive) return "[--avatar-ground:var(--surface-selected)]";
  if (row.isShaded) return `${ROW_GROUND} [--avatar-ground:var(--surface-selected)]`;
  return "[--avatar-ground:var(--sheet-canvas)]";
}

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

function describeRow(choice: NewChatChoice, isNameShared: boolean): string {
  if (choice.kind === "channel") return describeChannelMeta(choice.channel, isNameShared);
  return isNameShared ? describeNamesake(choice.person) : describeNewChatPresence(choice.person);
}

function nameKeyOf(choice: NewChatChoice): string {
  const { name } = choice.kind === "person" ? choice.person : choice.channel;
  return `${choice.kind}:${name.trim().toLowerCase()}`;
}

function findSharedNames(choices: ReadonlyArray<NewChatChoice>): ReadonlySet<string> {
  const byName = Map.groupBy(choices, nameKeyOf);
  return new Set([...byName].filter(([, named]) => named.length > 1).map(([key]) => key));
}

/** Scrollable list of people and channels inside the New chat dialog. */
export function NewChatRows(props: {
  readonly listId: string;
  readonly choices: ReadonlyArray<NewChatChoice>;
  /** Everyone, also those the search leaves out, to know which names are shared. */
  readonly allChoices: ReadonlyArray<NewChatChoice>;
  readonly pickedKeys: ReadonlySet<string>;
  readonly activeIndex: number;
  readonly hasFilter: boolean;
  readonly onHoverIndex: (index: number) => void;
  readonly onToggle: (choice: NewChatChoice) => void;
}) {
  const { allChoices } = props;
  const sharedNames = useMemo(() => findSharedNames(allChoices), [allChoices]);
  return (
    <div
      id={props.listId}
      role="listbox"
      aria-multiselectable="true"
      aria-label="People and channels"
      className="relative isolate -mx-2.5 flex min-h-0 flex-1 flex-col overflow-y-auto px-0"
    >
      <HoverGlide
        rows="[data-active]"
        follows="active"
        className={`rounded-[10px] ${ROW_GROUND}`}
      />
      {props.pickedKeys.size > 0 && (
        <HoverGlide
          rows="[role=option]:not([data-active], [data-shaded])"
          className={`rounded-[10px] ${ROW_GROUND}`}
        />
      )}
      {props.choices.map((choice, index) => {
        const isChecked = props.pickedKeys.has(choice.key);
        const isActive = index === props.activeIndex;
        const isShaded = isChecked && !props.hasFilter;
        const ground = readGround({ isActive, isShaded });
        const label = choice.kind === "person" ? choice.person.name : choice.channel.name;
        const isNameShared = sharedNames.has(nameKeyOf(choice));
        const isNamesake = isNameShared && choice.kind === "person";
        const meta = describeRow(choice, isNameShared);
        return (
          <button
            key={choice.key}
            id={`${props.listId}-${String(index)}`}
            data-active={isActive ? "" : undefined}
            data-shaded={isShaded ? "" : undefined}
            ref={isActive ? scrollActiveIntoView : undefined}
            type="button"
            role="option"
            tabIndex={-1}
            aria-selected={isChecked}
            onMouseEnter={() => {
              if (props.pickedKeys.size === 0 && !isActive) {
                props.onHoverIndex(index);
              }
            }}
            onClick={() => props.onToggle(choice)}
            className={`flex min-h-[44px] w-full shrink-0 cursor-pointer items-center gap-3 rounded-[10px] px-2.5 py-1 text-left text-[14px] leading-5 hover:[transition:--avatar-ground_80ms_step-end_allow-discrete] ${ground} ${
              isChecked ? "font-semibold" : "font-medium"
            }`}
          >
            <RowEmblem choice={choice} />
            <span className="min-w-0 flex-1 truncate text-ink">{label}</span>
            {(!isChecked || isNamesake) && (
              <span className="max-w-[60%] shrink-0 truncate text-[13px] font-normal text-ink-muted tabular-nums">
                {meta}
              </span>
            )}
            {isChecked && (
              <Check size={15} strokeWidth={2.4} className="shrink-0 text-ink" aria-hidden="true" />
            )}
          </button>
        );
      })}
    </div>
  );
}
