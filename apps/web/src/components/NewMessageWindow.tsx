import { type KeyboardEvent, type RefObject, useEffect, useRef, useState } from "react";

import { focusWithRing } from "../lib/focusRings.ts";
import { MAY_HAVE_BEEN_SENT } from "../lib/heldMailActions.ts";
import { useNewMessageHints } from "../lib/newMessageHints.ts";
import { fileDropHandlers } from "../lib/outgoingFiles.ts";
import { listMentionable } from "../lib/replyPeople.ts";
import type { SavedEmail } from "../lib/savedDrafts.ts";
import { createEmailDraft, type EmailStart } from "../lib/useEmailDraft.ts";
import { type Mentions, useMentions } from "../lib/useMentions.ts";
import { useNewMessage } from "../lib/useNewMessage.ts";
import type { StageNewMailInput } from "../lib/workspaceActions.ts";
import type { AccountSummary, ContactSuggestionView } from "../lib/workspaceTypes.ts";
import { ComposerBar } from "./ComposerBar.tsx";
import { NewMessageFields } from "./NewMessageFields.tsx";
import { NewMessageHeader } from "./NewMessageHeader.tsx";
import { NewMessageSender } from "./NewMessageSender.tsx";
import { NewMessageText } from "./NewMessageText.tsx";
import { OverlayShell } from "./ui/overlay-shell.tsx";

interface NewMessageWindowProps {
  readonly daemonMode: EmailStart["daemonMode"];
  readonly accounts: ReadonlyArray<AccountSummary>;
  /** The account whose mail is on screen, which a new email starts from. */
  readonly accountId: string | null;
  readonly openedEmail: SavedEmail | undefined;
  readonly allowSend: boolean;
  readonly revision: number;
  readonly contacts: ReadonlyArray<ContactSuggestionView>;
  readonly onStageEmail: (mail: StageNewMailInput) => Promise<boolean>;
  readonly onEnableSend?: (() => void) | undefined;
  readonly onOpenMail: (inboxId: string) => void;
  readonly onBindEmail: (email: SavedEmail) => void;
  /** Shows another email in this one's place. */
  readonly onStartAnother: (email: SavedEmail) => void;
  readonly onClose: () => void;
}

/** The first line that still needs filling in, where the keyboard starts. */
function findFirstEmpty({ subject, target }: SavedEmail): "subject" | "target" | "body" {
  if (subject === "") return "subject";
  return target === "" ? "target" : "body";
}

/** Gives the keyboard back to a line once a send that did not work is over. */
function useFocusAfterSending(isSending: boolean, lineRef: RefObject<HTMLElement | null>): void {
  const wasSendingRef = useRef(isSending);
  useEffect(() => {
    const isOver = wasSendingRef.current && !isSending;
    wasSendingRef.current = isSending;
    if (isOver) lineRef.current?.focus();
  }, [isSending, lineRef]);
}

/** What is written, for whom and from which account. It scrolls between the subject and the tools. */
function NewMessageBody(props: {
  readonly message: ReturnType<typeof useNewMessage>;
  readonly mailAccounts: ReadonlyArray<AccountSummary>;
  readonly contacts: ReadonlyArray<ContactSuggestionView>;
  readonly hints: ReturnType<typeof useNewMessageHints>;
  readonly mentions: Mentions;
  readonly targetRef: RefObject<HTMLInputElement | null>;
  readonly senderRef: RefObject<HTMLButtonElement | null>;
  readonly boxRef: RefObject<HTMLDivElement | null>;
}) {
  const { message } = props;
  const { draft, sender } = message;
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      {draft.mayHaveBeenSent === true && (
        <p className="px-[26px] pb-3 text-[13px] text-danger">{MAY_HAVE_BEEN_SENT}</p>
      )}
      <div className="flex shrink-0 flex-col gap-2 px-[26px]">
        <NewMessageFields
          email={draft}
          hints={props.hints}
          contacts={props.contacts}
          targetRef={props.targetRef}
          onChange={message.update}
          onOpenGoing={message.openGoing}
        />
        <NewMessageSender
          mailAccounts={props.mailAccounts}
          sender={sender}
          buttonRef={props.senderRef}
          onChange={(fromAccountId) => message.update({ fromAccountId })}
        />
      </div>
      <NewMessageText
        boxRef={props.boxRef}
        mentions={props.mentions}
        email={draft}
        written={message.written}
        accountId={sender?.id}
        signature={message.signature}
        isSending={message.isSending}
        isAttaching={message.isAttaching}
        onChange={message.update}
      />
    </div>
  );
}

/** The window a new mail is written in, over the app. Closing it keeps what is unfinished. */
export function NewMessageWindow(props: NewMessageWindowProps) {
  const { contacts, onClose } = props;
  const mailAccounts = props.accounts.filter(({ source, enabled }) => source === "mail" && enabled);
  const start = { daemonMode: props.daemonMode, mailAccounts, accountId: props.accountId };
  const senderRef = useRef<HTMLButtonElement>(null);
  const subjectRef = useRef<HTMLInputElement>(null);
  const targetRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const message = useNewMessage({
    start,
    opened: props.openedEmail,
    onStageEmail: props.onStageEmail,
    onOpenMail: props.onOpenMail,
    onBindEmail: props.onBindEmail,
    onClose,
    onAskAccount: () => focusWithRing(senderRef.current),
  });
  const { draft, sender, isSending } = message;
  const hints = useNewMessageHints(sender?.id, draft, props.revision);
  const mentions = useMentions(boxRef, {
    people: listMentionable({ to: draft.target, cc: draft.cc }, contacts, sender?.address),
  });
  const [firstEmpty] = useState(() => findFirstEmpty(draft));
  const firstLineRef = { subject: subjectRef, target: targetRef, body: boxRef }[firstEmpty];
  useFocusAfterSending(isSending, firstLineRef);

  const sendOnShortcut = (event: KeyboardEvent) => {
    const isInPopover = !event.currentTarget.contains(event.target as Node);
    if (isInPopover || event.defaultPrevented || event.nativeEvent.isComposing) return;
    if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
    event.preventDefault();
    if (!event.repeat) message.send();
  };
  return (
    <OverlayShell
      title="New message"
      widthClass="w-[720px]"
      heightClass="h-[620px]"
      initialFocus={() => firstLineRef.current}
      onClose={onClose}
    >
      <div
        className="@container flex min-h-0 flex-1 flex-col"
        onKeyDown={sendOnShortcut}
        {...fileDropHandlers(message.attach)}
      >
        <fieldset disabled={isSending} className="contents">
          <NewMessageHeader
            subject={draft.subject}
            subjectRef={subjectRef}
            onChangeSubject={(subject) => message.update({ subject })}
            onFinishSubject={() => targetRef.current?.focus()}
            onDiscard={message.discard}
            onClose={onClose}
            onStartAnother={
              message.isReopened
                ? () => props.onStartAnother(createEmailDraft({ ...start, daemonMode: "live" }))
                : undefined
            }
          />
          <NewMessageBody
            message={message}
            mailAccounts={mailAccounts}
            contacts={contacts}
            hints={hints}
            mentions={mentions}
            targetRef={targetRef}
            senderRef={senderRef}
            boxRef={boxRef}
          />
          <div className="shrink-0 px-3 pt-1 pb-2">
            <ComposerBar
              boxRef={boxRef}
              mentions={mentions}
              allowSend={props.allowSend}
              canSend={message.canSend}
              accountId={sender?.id}
              onAttachFiles={message.attach}
              onEnableSend={props.onEnableSend}
              onSend={message.send}
            />
          </div>
        </fieldset>
      </div>
    </OverlayShell>
  );
}
