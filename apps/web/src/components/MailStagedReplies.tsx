import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";

import { labelRecipients } from "@airdust/shared/mailRecipients";

import { findClientLogo } from "../lib/agentAccess.ts";
import {
  describeHeldMail,
  type HeldState,
  LOOKING_FOR_ANSWERS,
  SEND_LABELS,
} from "../lib/heldMailActions.ts";
import { describeTypedRecipients } from "../lib/mailPeople.ts";
import { discardOutboxWithUndo } from "../lib/networkActions.ts";
import { markReplyOnScreen } from "../lib/replyUndo.ts";
import { useSecondsLeft } from "../lib/useSecondsLeft.ts";
import type { MailThreadDetail } from "../lib/workspaceTypes.ts";
import { MailEntry } from "./MailEntry.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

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
  if (isOffline || reply.reason === "waiting_for_network") return "Waiting to send";
  if (departure === "waits-for-network") return "Queued to send";
  const { secondsLeft } = departure;
  if (secondsLeft === 0) return reply.reason === "waiting_for_mail" ? "" : "Sending…";
  return `Sending in ${String(secondsLeft)} ${secondsLeft === 1 ? "second" : "seconds"}`;
}

/** Whether a reply leaves now, so that there is nothing left to take back. */
function isLeaving(reply: StagedReply, departure: Departure, isOffline: boolean): boolean {
  if (isOffline || departure === "waits-for-network") return false;
  const isQueued = reply.outboxState === "pending_undo" && reply.reason === undefined;
  return isQueued && departure.secondsLeft === 0;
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

function ReplyButton(props: {
  readonly onClick: () => void;
  readonly busy?: boolean | undefined;
  readonly children: ReactNode;
}) {
  const isBusy = props.busy === true;
  return (
    <button
      type="button"
      aria-disabled={isBusy || undefined}
      onClick={() => {
        if (!isBusy) props.onClick();
      }}
      className={`airdust-press h-8 rounded-[9px] px-3.5 text-[14px] font-medium ${
        isBusy
          ? "cursor-default text-ink-muted"
          : "cursor-pointer text-ink-secondary hover:bg-surface-selected hover:text-ink"
      }`}
    >
      {props.children}
    </button>
  );
}

function StagedReplyButtons({
  inboxId,
  threadSubject,
  reply,
  actions,
  departure,
}: Omit<StagedReplyProps, "viewportRef"> & { readonly departure: Departure }) {
  const [busy, setBusy] = useState(false);
  const runDiscard = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await discardOutboxWithUndo({ id: reply.id, title: reply.subject || threadSubject });
    } finally {
      setBusy(false);
    }
  };
  if (isLeaving(reply, departure, actions.isOffline)) return null;
  if (reply.outboxState === "pending_undo") {
    const waitsForNetwork =
      departure === "waits-for-network" ||
      actions.isOffline ||
      reply.reason === "waiting_for_network";
    const canHurry = !waitsForNetwork && departure.secondsLeft > 0;
    return (
      <>
        {waitsForNetwork && reply.mayHaveBeenSent !== true ? (
          <>
            <ReplyButton busy={busy} onClick={() => actions.onCancelOutbox(reply.id, inboxId)}>
              Edit
            </ReplyButton>
            <ReplyButton busy={busy} onClick={() => void runDiscard()}>
              Cancel
            </ReplyButton>
          </>
        ) : (
          <ReplyButton busy={busy} onClick={() => actions.onCancelOutbox(reply.id, inboxId)}>
            Undo
          </ReplyButton>
        )}
        {reply.reason === LOOKING_FOR_ANSWERS && (
          <ReplyButton busy={busy} onClick={() => actions.onSendHeldMail(reply.id, inboxId)}>
            Send anyway
          </ReplyButton>
        )}
        {canHurry && (
          <ReplyButton busy={busy} onClick={() => actions.onSendNow(reply.id, inboxId)}>
            Send now
          </ReplyButton>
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

/** Which agent wrote a reply that goes out without having been approved. */
function WrittenBy({ name }: { readonly name: string }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 self-center text-[13px] leading-5 text-ink-muted">
      <SourceBrandIcon kind={findClientLogo(name)} size={14} />
      <span className="truncate">Written by {name}</span>
    </span>
  );
}

function StagedReplyEntry(props: StagedReplyProps) {
  const { reply, actions, viewportRef } = props;
  const departure = useDeparture(reply);
  const route = describeRoute(reply, actions.hasMoreAccounts);
  const hasEditedSubject = isEditedSubject(reply.subject, props.threadSubject);
  const actionsRef = useRef<HTMLDivElement>(null);
  useVisibleReplyUndo(reply.id, reply.outboxState === "pending_undo", actionsRef, viewportRef);
  const problem =
    reply.outboxState === "pending_undo" &&
    (actions.isOffline || reply.reason === "waiting_for_network")
      ? undefined
      : describeHeldMail(reply.outboxState, reply.reason);
  return (
    <MailEntry
      id={reply.id}
      face={{
        initials: initialsOf(reply.author),
        tint: "e",
        avatarUrl: reply.avatarUrl,
        senderEmail: reply.account,
        isOwn: true,
      }}
      name="You"
      writer={reply.sentBy !== undefined && <WrittenBy name={reply.sentBy} />}
      when={describeProgress(reply, departure, actions.isOffline)}
      recipients={
        route !== "" && (
          <p
            title={labelRecipients(reply)}
            className="truncate text-[13px] leading-[22px] text-ink-muted"
          >
            {route}
          </p>
        )
      }
    >
      {hasEditedSubject && (
        <p className="mb-0.5 text-[13px] font-medium text-ink-secondary">{reply.subject}</p>
      )}
      <p className="text-[15px] leading-6 tracking-[-0.003em] whitespace-pre-wrap text-ink">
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
