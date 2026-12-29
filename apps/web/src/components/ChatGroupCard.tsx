import { UsersRound } from "lucide-react";
import { type ReactElement, useContext } from "react";

import type { ChatGroupView } from "@airdust/contracts";

import { ChatMessageContext, ChatPersonContext } from "../lib/chatPersonContext.ts";
import { readChatGroup, useChatGroup } from "../lib/useChatGroup.ts";
import { useSoleCard } from "../lib/useSoleCard.ts";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { PopPanel } from "./ui/pop-panel.tsx";

const NAMES_SHOWN = 3;
const FACES_SHOWN = 8;

/** Such as `You, Annelie, Sipho and 11 more`. */
function describePeople({ people, total }: ChatGroupView): string {
  const own = people.filter(({ isSelf }) => isSelf);
  const others = people.filter(({ isSelf }) => !isSelf);
  const names = [...own.map(() => "You"), ...others.map(({ name }) => name.split(" ")[0] ?? name)];
  const shown = names.slice(0, NAMES_SHOWN);
  const left = total - shown.length;
  if (left > 0) return `${shown.join(", ")} and ${String(left)} more`;
  const last = shown.pop() ?? "";
  return shown.length > 0 ? `${shown.join(", ")} and ${last}` : last;
}

function GroupPeople({ group }: { readonly group: ChatGroupView }) {
  if (group.people.length === 0) return null;
  return (
    <div className="mt-3 flex flex-col gap-2">
      <div className="flex gap-1.5">
        {group.people.slice(0, FACES_SHOWN).map(({ id, name, initials, tint, avatarUrl }) => (
          <span key={id} title={name} className="inline-flex">
            <AvatarBadge size="sm" initials={initials} tint={tint} avatarUrl={avatarUrl} />
          </span>
        ))}
      </div>
      <p className="text-[13px] leading-[18px] text-ink-secondary">{describePeople(group)}</p>
    </div>
  );
}

function describeTotal(group: ChatGroupView | null | undefined): string | undefined {
  if (group === undefined) return undefined;
  if (group === null) return "This group could not be read";
  if (group.total === 0) return "Slack does not say who is in it";
  return group.total === 1 ? "1 person" : `${String(group.total)} people`;
}

/** Card showing what a mentioned group is for and who is in it. A click lists all of them. */
export function ChatGroupCard(props: { readonly handle: string; readonly trigger: ReactElement }) {
  const { handle } = props;
  const { channelId, onShowPeople } = useContext(ChatPersonContext);
  const messageId = useContext(ChatMessageContext)?.id ?? "";
  const mentioned = { channelId, messageId, handle };
  const { isOpen, isReplaced, setIsOpen } = useSoleCard();
  const group = useChatGroup(mentioned, isOpen);
  const prefetch = () => void readChatGroup(mentioned);
  const total = describeTotal(group);
  return (
    <PopPanel
      label={handle}
      trigger={props.trigger}
      isOpen={isOpen}
      onOpenChange={setIsOpen}
      openOnHover
      returnsFocus={!isReplaced}
      onTriggerClick={(event) => {
        if (onShowPeople === undefined) return;
        event.preventDefault();
        setIsOpen(false);
        onShowPeople(mentioned);
      }}
      onTriggerPointerEnter={prefetch}
      onTriggerFocus={prefetch}
      side="bottom"
      align="start"
      className="w-[292px] rounded-[15px] p-[15px] [--avatar-ground:var(--sheet-canvas)]"
    >
      <div className="flex items-center gap-[11px]">
        <span className="inline-flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-full bg-avatar-blank text-ink-secondary">
          <UsersRound size={20} strokeWidth={2} aria-hidden="true" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-[14.5px] leading-5 font-semibold wrap-break-word text-ink">
            {group?.name ?? `@${handle}`}
          </span>
          {total !== undefined && (
            <span className="text-[13px] leading-[18px] text-ink-muted">{total}</span>
          )}
        </div>
      </div>
      {group?.description !== undefined && (
        <p className="mt-3 line-clamp-3 text-[13px] leading-[18px] text-ink-secondary">
          {group.description}
        </p>
      )}
      {group && <GroupPeople group={group} />}
    </PopPanel>
  );
}
