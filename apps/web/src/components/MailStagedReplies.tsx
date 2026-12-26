import { type ReactNode, type RefObject, useEffect, useRef } from "react";

import { labelRecipients } from "@airdust/shared/mailRecipients";

import {
  describeHeldMail,
  type HeldState,
  LOOKING_FOR_ANSWERS,
  SEND_LABELS,
  WAITING_FOR_NETWORK,
} from "../lib/heldMailActions.ts";
import { describeTypedRecipients } from "../lib/mailPeople.ts";
import { markReplyOnScreen } from "../lib/replyUndo.ts";
import { useSecondsLeft } from "../lib/useSecondsLeft.ts";
import type { MailThreadDetail } from "../lib/workspaceTypes.ts";
import { MailEntry } from "./MailEntry.tsx";

/** What can be done with a queued or unsent reply. */
export interface StagedReplyActions {
  readonly allowSend: boolean;
  readonly isOffline: boolean;
  /** Whether there are more accounts, so that a reply has to say which one it goes out from. */
  readonly hasMoreAccounts: boolean;
  readonly onCancelOutbox: (outboxId: string, inboxId: string) => void;
  readonly onSendNow: (outboxId: string, inboxId: string) => void;
  readonly onSendHeldMail: (outboxId: string, inboxId: string) => void;
  readonly onEditHeldMail: (outboxId: string, inboxId: string) => void;
  readonly onEnableSend: () => void;
}

type StagedReply = MailThreadDetail["stagedReplies"][number];

interface StagedReplyProps {
  readonly inboxId: string;
  readonly threadSubject: string;
  readonly reply: StagedReply;
  readonly actions: StagedReplyActions;
  readonly viewportRef: RefObject<HTMLElement | null>;
}

function initialsOf(label: string): string {
  const words = label.split(/[\s@._-]+/).filter((word) => word !== "");
  const [first = "", second = ""] = words;
  const initials = second === "" ? first.slice(0, 2) : `${first.charAt(0)}${second.charAt(0)}`;
  return initials.toUpperCase() || "ME";
}

function isHeld(state: string | undefined): state is HeldState {
  return state !== undefined && Object.hasOwn(SEND_LABELS, state);
}

/** When a queued reply goes out. Nobody knows while it waits for a connection. */
type Departure = "waits-for-network" | { readonly secondsLeft: number };

function useDeparture(reply: StagedReply): Departure {
  const secondsLeft = useSecondsLeft(reply.sendsAt);
  return secondsLeft === undefined ? "waits-for-network" : { secondsLeft };
}

/** Says what happens with a reply now, as in "Sending in 8 seconds", unless its problem does. */
function describeProgress(reply: StagedReply, departure: Departure, isOffline: boolean): string {
  if (reply.outboxState !== "pending_undo") return reply.time;
  if (reply.reason === LOOKING_FOR_ANSWERS) return "";
  if (departure === "waits-for-network") {
    return isOffline || reply.reason === "waiting_for_network"
      ? WAITING_FOR_NETWORK
      : "Queued to send";
  }
  const { secondsLeft } = departure;
  if (secondsLeft === 0) return reply.reason === "waiting_for_mail" ? "" : "Sending…";
  return `Sending in ${String(secondsLeft)} ${secondsLeft === 1 ? "second" : "seconds"}`;
}

function useVisibleReplyUndo(
  replyId: string,
  isUndoable: boolean,
  targetRef: RefObject<HTMLElement | null>,
  viewportRef: RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    if (!isUndoable || targetRef.current === null) return;
    let leave: (() => void) | undefined;
    const sync = (isVisible: boolean) => {
      if (isVisible && leave === undefined) leave = markReplyOnScreen(replyId);
      else if (!isVisible && leave !== undefined) {
        leave();
        leave = undefined;
      }
    };
    const observer = new IntersectionObserver(
      (entries) => sync(entries.at(-1)?.isIntersecting === true),
      { root: viewportRef.current, threshold: 0.1 },
    );
    observer.observe(targetRef.current);
    return () => {
      observer.disconnect();
      leave?.();
    };
  }, [isUndoable, replyId, targetRef, viewportRef]);
}

function ReplyButton(props: { readonly onClick: () => void; readonly children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      className="airdust-press h-8 cursor-pointer rounded-[9px] px-3.5 text-[14px] font-medium text-ink-secondary hover:bg-surface-selected hover:text-ink"
    >
      {props.children}
    </button>
  );
}

function StagedReplyButtons({
  inboxId,
  reply,
  actions,
  departure,
}: Omit<StagedReplyProps, "viewportRef"> & { readonly departure: Departure }) {
  if (reply.outboxState === "pending_undo") {
    const canHurry = departure !== "waits-for-network" && departure.secondsLeft > 0;
    return (
      <>
        <ReplyButton onClick={() => actions.onCancelOutbox(reply.id, inboxId)}>Undo</ReplyButton>
        {reply.reason === LOOKING_FOR_ANSWERS && (
          <ReplyButton onClick={() => actions.onSendHeldMail(reply.id, inboxId)}>
            Send anyway
          </ReplyButton>
        )}
        {canHurry && (
          <ReplyButton onClick={() => actions.onSendNow(reply.id, inboxId)}>Send now</ReplyButton>
        )}
      </>
    );
  }
  if (!isHeld(reply.outboxState)) return null;
  return (
    <>
      <ReplyButton onClick={() => actions.onEditHeldMail(reply.id, inboxId)}>Edit</ReplyButton>
      {actions.allowSend ? (
        <ReplyButton key="send" onClick={() => actions.onSendHeldMail(reply.id, inboxId)}>
          {SEND_LABELS[reply.outboxState]}
        </ReplyButton>
      ) : (
        <ReplyButton key="enable-send" onClick={actions.onEnableSend}>
          Enable sending…
        </ReplyButton>
      )}
    </>
  );
}

function describeRoute(reply: StagedReply, hasMoreAccounts: boolean): string {
  const parts = [
    reply.to !== "" ? describeTypedRecipients(reply.to) : "",
    reply.cc !== "" ? `cc ${describeTypedRecipients(reply.cc).slice(3)}` : "",
    reply.bcc !== "" ? `bcc ${describeTypedRecipients(reply.bcc).slice(3)}` : "",
    hasMoreAccounts ? `via ${reply.account}` : "",
  ];
  return parts.filter((part) => part !== "").join(" · ");
}

function isEditedSubject(subject: string | undefined, threadSubject: string): boolean {
  if (subject === undefined || subject.length === 0) return false;
  const replySubject = /^re:/i.test(threadSubject) ? threadSubject : `Re: ${threadSubject}`;
  return subject !== threadSubject && subject !== replySubject;
}

function StagedReplyEntry(props: StagedReplyProps) {
  const { reply, actions, viewportRef } = props;
  const departure = useDeparture(reply);
  const route = describeRoute(reply, actions.hasMoreAccounts);
  const hasEditedSubject = isEditedSubject(reply.subject, props.threadSubject);
  const actionsRef = useRef<HTMLDivElement>(null);
  useVisibleReplyUndo(reply.id, reply.outboxState === "pending_undo", actionsRef, viewportRef);
  const problem =
    reply.reason === "waiting_for_network"
      ? undefined
      : describeHeldMail(reply.outboxState, reply.reason);
  return (
    <MailEntry
      id={reply.id}
      face={{ initials: initialsOf(reply.author), tint: "e", senderEmail: reply.account }}
      name="You"
      when={describeProgress(reply, departure, actions.isOffline)}
    >
      {route !== "" && (
        <p
          title={labelRecipients(reply)}
          className="truncate text-[13px] leading-[22px] text-ink-muted"
        >
          {route}
        </p>
      )}
      {hasEditedSubject && (
        <p className="mt-0.5 text-[13px] font-medium text-ink-secondary">{reply.subject}</p>
      )}
      <p className="mt-0.5 text-[15px] leading-6 tracking-[-0.003em] whitespace-pre-wrap text-ink">
        {reply.body}
      </p>
      {problem !== undefined && (
        <p
          className={`mt-1.5 text-[13px] ${reply.outboxState === "pending_undo" ? "text-ink-muted" : "text-danger"}`}
        >
          {problem}
        </p>
      )}
      <div ref={actionsRef} className="mt-3 -ml-3.5 flex gap-1.5 empty:hidden">
        <StagedReplyButtons {...props} departure={departure} />
      </div>
    </MailEntry>
  );
}

/** Replies that wait to go out or were not sent, in the shape of the mails they follow. */
export function MailStagedReplies(props: {
  readonly inboxId: string;
  readonly threadSubject: string;
  readonly replies: ReadonlyArray<StagedReply>;
  readonly actions: StagedReplyActions;
  readonly viewportRef: RefObject<HTMLElement | null>;
}) {
  return props.replies.map((reply) => (
    <StagedReplyEntry
      key={reply.id}
      inboxId={props.inboxId}
      threadSubject={props.threadSubject}
      reply={reply}
      actions={props.actions}
      viewportRef={props.viewportRef}
    />
  ));
}
