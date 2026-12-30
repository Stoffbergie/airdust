import type { ReactNode, RefObject } from "react";

import { toDraftText } from "../../lib/draftText.ts";
import { MAY_HAVE_BEEN_SENT } from "../../lib/heldMailActions.ts";
import { toComposerFiles } from "../../lib/newMessage/messageFiles.ts";
import type { Recipient } from "../../lib/newMessage/recipients.ts";
import type { useMessageDraft } from "../../lib/newMessage/useMessageDraft.ts";
import { useNewMessageHints } from "../../lib/newMessageHints.ts";
import { fileDropHandlers } from "../../lib/outgoingFiles.ts";
import { listMentionable } from "../../lib/replyPeople.ts";
import { useFocusAfterSending } from "../../lib/useNewMessage.ts";
import type { ContactSuggestionView } from "../../lib/workspaceTypes.ts";
import { FailureText } from "../FailureText.tsx";
import { MailSignature } from "../MailSignature.tsx";
import { MessageComposer } from "../MessageComposer.tsx";
import { MailLines } from "./MailLines.tsx";
import { MailSender } from "./MailSender.tsx";

const LIST_FORMAT = new Intl.ListFormat("en-GB");

type Message = ReturnType<typeof useMessageDraft>;

interface MessageWriterProps {
  /** Who gets it, over the text. Files can be dropped there too. */
  readonly address: ReactNode;
  readonly message: Message;
  readonly contacts: ReadonlyArray<ContactSuggestionView>;
  readonly revision: number;
  readonly boxRef: RefObject<HTMLDivElement | null>;
  readonly subjectRef: RefObject<HTMLInputElement | null>;
  readonly senderRef: RefObject<HTMLButtonElement | null>;
  readonly onEnableSend: (() => void) | undefined;
}

/** Why a message stays here: something to take out first, or a send that did not work. */
function MessageNotice({ message }: { readonly message: Message }) {
  const { draft, error, hasWrongFile } = message;
  const notes = [
    draft.mayHaveBeenSent === true ? { text: MAY_HAVE_BEEN_SENT } : undefined,
    hasWrongFile
      ? { text: "Teams only takes pictures from here. Take out the other files." }
      : undefined,
    error,
  ].filter((note) => note !== undefined);
  return notes.map((note) => (
    <p key={note.text} role="status" className="px-4 pt-2.5 text-[13px] text-danger">
      <FailureText notice={note} />
    </p>
  ));
}

function nameEveryone(people: ReadonlyArray<Recipient>): string {
  const names = people.map(({ kind, name }) =>
    kind === "person" && !name.includes("@") ? (name.split(" ")[0] ?? name) : name,
  );
  return LIST_FORMAT.format(names);
}

/** What stands over the text of a mail. The conversation it may belong to is looked up here. */
function MailTop(
  props: Pick<MessageWriterProps, "message" | "contacts" | "revision" | "boxRef" | "subjectRef">,
) {
  const { message } = props;
  const hints = useNewMessageHints(message.sender?.id, message.draft, props.revision);
  return (
    <MailLines
      email={message.draft}
      going={hints.going}
      contacts={props.contacts}
      subjectRef={props.subjectRef}
      onChange={message.update}
      onOpenGoing={message.openGoing}
      onLeave={() => props.boxRef.current?.focus()}
    />
  );
}

function MailBottom({ message }: { readonly message: Message }) {
  const { draft } = message;
  return (
    <>
      <MailSignature
        signature={message.signature}
        withSignature={draft.withSignature}
        onChange={(withSignature) => message.update({ withSignature })}
      />
      {draft.original !== undefined && (
        <blockquote className="my-3 rounded-[10px] bg-soft px-3 py-2.5 text-[12.5px] leading-[1.5] [overflow-wrap:anywhere] whitespace-pre-wrap text-ink-muted">
          {draft.original.preview}
        </blockquote>
      )}
    </>
  );
}

/** Where a new message is written. A mail has a subject and a sender, and a chat only its text. */
export function MessageWriter(props: MessageWriterProps) {
  const { message, contacts, boxRef } = props;
  const { draft, way, sender, isSending } = message;
  const isMail = way?.kind !== "chat";
  const accountId = isMail ? sender?.id : way.key;
  useFocusAfterSending(isSending, boxRef);
  const people = listMentionable({ to: draft.target, cc: draft.cc }, contacts, sender?.address);
  const files = toComposerFiles(
    {
      attachments: draft.attachments,
      isAttaching: message.isAttaching,
      attach: message.attach,
      onChange: (attachments) => message.update({ attachments }),
    },
    accountId,
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col [--composer-bg:transparent] [&_[role=textbox]]:min-h-[104px]">
      <div {...fileDropHandlers(files.onAttach)}>{props.address}</div>
      <MessageComposer
        boxRef={boxRef}
        messageKey={draft.id}
        label="Message"
        placeholder={isMail ? "Write something" : `Write to ${nameEveryone(message.people)}`}
        written={message.written}
        onChange={(next) => {
          const { text: body, written } = toDraftText(next);
          message.update({ body, written });
        }}
        accountId={accountId}
        isFirst={message.isFirst}
        mentionable={isMail ? { people } : undefined}
        sendKey={isMail ? "modifier-enter" : "enter"}
        allowSend={message.allowSend}
        canSend={message.canSend}
        isDisabled={isSending}
        onSend={message.send}
        onEnableSend={props.onEnableSend}
        files={files}
        isBrief
        top={
          <>
            <MessageNotice message={message} />
            {isMail && <MailTop {...props} />}
          </>
        }
        below={isMail && <MailBottom message={message} />}
        aside={
          isMail && (
            <MailSender
              mailAccounts={message.mailAccounts}
              sender={sender}
              buttonRef={props.senderRef}
              onChange={(fromAccountId) => message.update({ fromAccountId })}
            />
          )
        }
      />
    </div>
  );
}
