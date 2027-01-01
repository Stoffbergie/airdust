import { type MouseEvent, type ReactElement, useContext, useState } from "react";

import type { AvatarTint, ChatPersonView } from "@airdust/contracts";

import { CopyAddress } from "../../../ui/controls/copy-address.tsx";
import { AvatarBadge } from "../../../ui/icons/avatar-badge.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";
import { describePresence, presenceTextTone } from "../../../ui/icons/presence-mark.tsx";
import { PopPanel } from "../../../ui/popups/pop-panel.tsx";
import { startPersonCall } from "../../calls/startPersonCall.ts";
import { holdCardsUntilMoved, useSoleCard } from "../conversation/useSoleCard.ts";
import { ChatPersonContext, type ChatPersonContextValue } from "./chatPersonContext.ts";
import { type ChatPersonFallback, resolvePersonIdentity } from "./chatPersonIdentity.ts";
import { prefetchChatPerson, readChatPerson, useChatPerson } from "./useChatPerson.ts";

function PersonHeader(props: {
  readonly name: string;
  readonly role: string | undefined;
  readonly email: string | undefined;
  readonly initials: string;
  readonly tint: AvatarTint;
  readonly avatarUrl: string | undefined;
  readonly presence: ChatPersonView["presence"];
}) {
  return (
    <div className="flex items-center gap-[11px]">
      <AvatarBadge
        size="card"
        initials={props.initials}
        tint={props.tint}
        avatarUrl={props.avatarUrl}
        presence={props.presence}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <span className="min-w-0 text-[14.5px] leading-5 font-semibold wrap-break-word text-ink">
            {props.name}
          </span>
          {props.role !== undefined && (
            <span
              title={props.role}
              className="max-w-full min-w-0 truncate text-[12.5px] leading-[18px] text-ink-muted"
            >
              {props.role}
            </span>
          )}
        </div>
        {props.email !== undefined && <CopyAddress email={props.email} />}
      </div>
    </div>
  );
}

function PersonFacts(props: {
  readonly presence: ChatPersonView["presence"];
  readonly activity: string | undefined;
  /** What they wrote about themselves. */
  readonly statusText: string | undefined;
  readonly nextEvent: ChatPersonView["nextEvent"];
  readonly onOpenEvent?: (() => void) | undefined;
}) {
  const { presence, activity, statusText, nextEvent, onOpenEvent } = props;
  if ([activity, statusText, nextEvent].every((fact) => fact === undefined)) return null;
  const eventLine = nextEvent && `${nextEvent.title} together ${nextEvent.when}`;
  const statusTone = presenceTextTone(presence);
  const statusClass = statusTone === undefined ? "text-ink-secondary" : `font-medium ${statusTone}`;
  const clockClass = statusTone ?? "text-ink-muted";
  return (
    <div className="mt-3 flex flex-col gap-[5px]">
      {activity !== undefined && (
        <div className={`flex gap-[9px] text-[13px] leading-[18px] ${statusClass}`}>
          <Icon name="clock" size="small" className={`mt-px shrink-0 ${clockClass}`} />
          <span className="min-w-0">{activity}</span>
        </div>
      )}
      {statusText !== undefined && (
        <div className="flex gap-[9px] text-[13px] leading-[18px] text-ink-secondary">
          <Icon name="chat" size="small" className="mt-px text-ink-muted" />
          <span className="line-clamp-3 min-w-0 wrap-anywhere">{statusText}</span>
        </div>
      )}
      {eventLine !== undefined &&
        (onOpenEvent === undefined ? (
          <div className="flex items-center gap-[9px] text-[13px] leading-[18px] text-ink-secondary">
            <Icon name="calendar" size="small" className="text-ink-muted" />
            <span className="min-w-0 truncate">{eventLine}</span>
          </div>
        ) : (
          <button
            type="button"
            onClick={onOpenEvent}
            className="flex min-w-0 cursor-pointer items-center gap-[9px] text-left text-[13px] leading-[18px] text-ink-secondary transition-colors hover:text-ink"
          >
            <Icon name="calendar" size="small" className="text-ink-muted" />
            <span className="min-w-0 truncate">{eventLine}</span>
          </button>
        ))}
    </div>
  );
}

const ACTION_BUTTON =
  "inline-flex h-8 flex-1 cursor-pointer items-center justify-center rounded-full bg-ink/[0.06] text-[13px] leading-[18px] font-semibold text-ink transition-colors hover:bg-ink/[0.11]";

function PersonActions(props: {
  readonly onMessage?: (() => void) | undefined;
  readonly onCall?: (() => void) | undefined;
}) {
  if (props.onMessage === undefined && props.onCall === undefined) return null;
  return (
    <div className="mt-[13px] flex gap-1.5">
      {props.onMessage !== undefined && (
        <button type="button" onClick={props.onMessage} className={ACTION_BUTTON}>
          Message
        </button>
      )}
      {props.onCall !== undefined && (
        <button type="button" onClick={props.onCall} className={ACTION_BUTTON}>
          Call
        </button>
      )}
    </div>
  );
}

function resolvePersonCard(person: ChatPersonView | null, fallback: ChatPersonFallback) {
  const isSelf =
    person?.isSelf === true || (person?.name === undefined && fallback.isSelf === true);
  const presence: ChatPersonView["presence"] = isSelf ? "unknown" : (person?.presence ?? "unknown");
  return {
    ...resolvePersonIdentity(person, fallback),
    isSelf,
    presence,
    activity: isSelf ? person?.ownDay : describePresence({ ...person, presence }),
    statusText: isSelf ? undefined : person?.statusText,
    nextEvent: person?.nextEvent,
    dmId: isSelf ? undefined : person?.dmId,
    callUrl: isSelf ? undefined : person?.callUrl,
  };
}

/** How to get to the chat with someone. Absent when it is the one that is open. */
function findWayToChat(
  { id, dmId, isSelf, canStartChat }: ChatPersonView,
  { channelId, accountId, onOpenChat, onStartChat }: ChatPersonContextValue,
): (() => void) | undefined {
  if (isSelf || dmId === channelId) return undefined;
  if (dmId !== undefined) return () => onOpenChat(dmId);
  if (canStartChat !== true || accountId === undefined || onStartChat === undefined)
    return undefined;
  return () => onStartChat({ accountId, personId: id });
}

/** Card showing who someone is, their availability, next event together, and supported actions. */
export function ChatPersonCard(props: {
  readonly personId: string;
  readonly fallback: ChatPersonFallback;
  readonly trigger: ReactElement;
  /** Has a click go to the chat with them. Where that leads nowhere the card stays open. */
  readonly opensChatOnClick?: boolean | undefined;
  /** Has a click show them beside the conversation, where there is room for that. */
  readonly opensDetailsOnClick?: boolean | undefined;
}) {
  const { personId, fallback } = props;
  const ctx = useContext(ChatPersonContext);
  const { isOpen, isReplaced, setIsOpen } = useSoleCard();
  const prefetch = () => prefetchChatPerson(ctx.channelId, personId, ctx.revision);
  const person = useChatPerson({
    channelId: ctx.channelId,
    personId,
    isOpen,
    revision: ctx.revision,
  });
  const card = resolvePersonCard(person, fallback);
  /** The call then has the focus, so the card that closes must not take it back. */
  const [isCalling, setIsCalling] = useState(false);
  const openChat = async (mention: Element) => {
    const found = person ?? (await readChatPerson(ctx.channelId, personId, ctx.revision));
    const go = found === null ? undefined : findWayToChat(found, ctx);
    if (mention.isConnected) {
      setIsOpen(go === undefined);
      go?.();
    }
  };
  const handleClick = (event: MouseEvent<HTMLElement>) => {
    if (props.opensDetailsOnClick === true && ctx.onShowPerson !== undefined) {
      event.preventDefault();
      holdCardsUntilMoved(event);
      setIsOpen(false);
      ctx.onShowPerson({ personId, fallback });
      return;
    }
    if (props.opensChatOnClick !== true || card.isSelf) return;
    event.preventDefault();
    void openChat(event.currentTarget);
  };
  const openEvent =
    card.nextEvent !== undefined && ctx.onOpenCalendarEvent !== undefined
      ? () => {
          setIsOpen(false);
          ctx.onOpenCalendarEvent?.(card.nextEvent?.id ?? "");
        }
      : undefined;
  const openMessage =
    card.dmId !== undefined
      ? () => {
          setIsOpen(false);
          ctx.onOpenChat(card.dmId ?? "");
        }
      : undefined;
  const openCall =
    card.callUrl !== undefined && person !== null
      ? () => {
          setIsCalling(person.callAccountId !== undefined);
          setIsOpen(false);
          startPersonCall({ person, name: card.name, avatarUrl: card.avatarUrl });
        }
      : undefined;

  return (
    <PopPanel
      label={card.name}
      trigger={props.trigger}
      isOpen={isOpen}
      onOpenChange={(isOpening) => {
        if (isOpening) setIsCalling(false);
        setIsOpen(isOpening);
      }}
      openOnHover
      returnsFocus={!isReplaced && !isCalling}
      onTriggerClick={handleClick}
      onTriggerPointerEnter={prefetch}
      onTriggerFocus={prefetch}
      side="bottom"
      align="start"
      className="w-[292px] rounded-[15px] p-[15px] [--avatar-ground:var(--sheet-canvas)]"
    >
      <PersonHeader
        name={card.name}
        role={card.role}
        email={card.email}
        initials={card.initials}
        tint={card.tint}
        avatarUrl={card.avatarUrl}
        presence={card.presence}
      />
      <PersonFacts
        presence={card.presence}
        activity={card.activity}
        statusText={card.statusText}
        nextEvent={card.nextEvent}
        onOpenEvent={openEvent}
      />
      <PersonActions onMessage={openMessage} onCall={openCall} />
    </PopPanel>
  );
}
