import { type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from "react";

import type { MailReplyTargets } from "@airdust/contracts";
import { isSameShownMessage } from "@airdust/shared/mailMessageId";
import { labelRecipients } from "@airdust/shared/mailRecipients";

import { CHAT_COLUMN } from "../lib/chatColumn.ts";
import { useIsAttaching, useIsSending } from "../lib/draftActivity.ts";
import { hasWords, readDraftText, toDraftText } from "../lib/draftText.ts";
import { MAY_HAVE_BEEN_SENT } from "../lib/heldMailActions.ts";
import type { MentionSource } from "../lib/mentions.ts";
import {
  type AcceptedFiles,
  attachFiles,
  findAcceptedFiles,
  keepAccepted,
  type PickedFile,
} from "../lib/outgoingFiles.ts";
import {
  listMentionable,
  listPeople,
  resolveReplyPeople,
  warnMissingRecipient,
} from "../lib/replyPeople.ts";
import {
  isTied,
  keepAnsweredMessage,
  type MailPeople,
  newDraftId,
  releaseEmptyReply,
  type SavedReply,
  useSavedReply,
} from "../lib/savedDrafts.ts";
import {
  restoreWaitingTexts,
  sendChatText,
  sendMailReply,
  type SendReply,
} from "../lib/sendReply.ts";
import { TYPING_PAUSE_MS } from "../lib/useSingleKeyShortcuts.ts";
import type { SuggestedReply } from "../lib/useSuggestedReply.ts";
import type { ContactSuggestionView } from "../lib/workspaceTypes.ts";
import { readWrittenDom } from "../lib/writtenDom.ts";
import { type ComposerFiles, MessageComposer } from "./MessageComposer.tsx";
import { ReplyPeople } from "./ReplyPeople.tsx";

const CONVERSATION_COLUMN = `pt-2 pb-5 ${CHAT_COLUMN}`;

const NO_CONTACTS: ReadonlyArray<ContactSuggestionView> = [];

interface LockedComposerBarProps {
  readonly isChat?: boolean | undefined;
  /** Where the box stands, when that is not the column of a conversation. */
  readonly column?: string | undefined;
  /** The chat it is in, whose people the text can name. */
  readonly channelId?: string | undefined;
  readonly draftKey: string;
  /** Names the box for screen readers, such as "Message Annelie". */
  readonly label: string;
  /** What the empty box says while no message is picked to answer. */
  readonly placeholder?: string | undefined;
  readonly accountId: string | undefined;
  /** The address a mail reply goes out from, which is always the one its thread arrived at. */
  readonly lockedAccount?: string | undefined;
  /** Whom the fields of a mail reply can complete. */
  readonly contacts?: ReadonlyArray<ContactSuggestionView> | undefined;
  readonly allowSend: boolean;
  readonly replyTargets?: MailReplyTargets | undefined;
  readonly answeredItemId?: string | undefined;
  /** Whether the text answers a message although none was picked, as in a thread in WhatsApp. */
  readonly isAnswer?: boolean | undefined;
  readonly canFollowNewest?: boolean | undefined;
  readonly sendBlocked?: boolean | undefined;
  readonly notice?: ReactNode;
  readonly signature?: ReactNode;
  readonly inputRef?: RefObject<HTMLDivElement | null> | undefined;
  readonly onEnableSend?: (() => void) | undefined;
  /** Arrow up while the box is empty. */
  readonly onEditLast?: (() => void) | undefined;
  /** A reply to offer while nothing else is written. */
  readonly suggestion?: SuggestedReply | undefined;
  readonly onSend: SendReply;
  /** Called with a promise that resolves once the send succeeds or finishes restoring on failure. */
  readonly onSendStarted?: ((sending: Promise<boolean>) => void) | undefined;
}

/** The unfinished reply in this box: its text, files and recipients, and whether it is on its way. */
function useReplyDraft(
  draftKey: string,
  targets: MailReplyTargets | undefined,
  answeredItemId: string | undefined,
) {
  const saved = useSavedReply(draftKey, answeredItemId);
  const submitting = useIsSending(draftKey);
  const isAttaching = useIsAttaching([saved.id, ...(saved.previousIds ?? [])]);
  useEffect(() => {
    restoreWaitingTexts(draftKey);
    releaseEmptyReply(draftKey);
  }, [draftKey]);

  const labelPeople = (reply: SavedReply) =>
    targets && labelRecipients(resolveReplyPeople(targets, reply));
  const recipients = labelPeople(saved);
  const isKept = isSameShownMessage(saved.answeredItemId ?? "", answeredItemId ?? "");
  const needsMessage = isTied(saved) && !isKept;
  useEffect(() => {
    if (needsMessage) keepAnsweredMessage(draftKey, answeredItemId, recipients);
  }, [needsMessage, draftKey, answeredItemId, recipients]);

  const updateReply = (patch: Partial<SavedReply>) => {
    const label = labelPeople({ ...saved, ...patch });
    saved.update(label === undefined ? patch : { ...patch, recipients: label });
  };
  const handleFiles = (picked: ReadonlyArray<PickedFile>, accepted: AcceptedFiles) => {
    const files = keepAccepted(picked, accepted);
    if (submitting || files.length === 0) return;
    const id = saved.id ?? newDraftId("reply");
    void attachFiles(
      { id, previousIds: saved.previousIds, attachments: saved.attachments },
      files,
      {
        keepDraft: () => updateReply({ id }),
        addFiles: (added) => saved.addFiles(id, added),
      },
    );
  };
  return { saved, submitting, isAttaching, updateReply, handleFiles };
}

/** Whom the text can name: who is in the chat, or who gets the reply. */
function findMentionable(
  { channelId, contacts = NO_CONTACTS, lockedAccount }: LockedComposerBarProps,
  people: MailPeople | undefined,
): MentionSource {
  if (channelId !== undefined) return { channelId };
  return { people: people === undefined ? [] : listMentionable(people, contacts, lockedAccount) };
}

/**
 * Leaves the box a moment after a reply went out, unless something is typed or sent by then, or
 * another conversation has its place.
 */
function useLeaveAfterSend() {
  const timerRef = useRef<number>(undefined);
  const isShownRef = useRef(true);
  useEffect(() => {
    isShownRef.current = true;
    return () => {
      isShownRef.current = false;
      window.clearTimeout(timerRef.current);
    };
  }, []);
  return {
    stay: () => window.clearTimeout(timerRef.current),
    leaveSoon: (boxRef: RefObject<HTMLElement | null>, textInBox: string) => {
      if (!isShownRef.current) return;
      timerRef.current = window.setTimeout(() => {
        const box = boxRef.current;
        if (box !== null && toDraftText(readWrittenDom(box)).text === textInBox) box.blur();
      }, TYPING_PAUSE_MS);
    },
  };
}

function toSubmittedRecipients(people: ReturnType<typeof resolveReplyPeople>, saved: SavedReply) {
  return {
    to: people.to,
    cc: people.cc,
    ...(people.bcc.length > 0 ? { bcc: people.bcc } : {}),
    ...(saved.people !== undefined ? { subject: people.subject } : {}),
    replyMode: saved.replyMode,
  };
}

function openLinesPatch(
  targets: MailReplyTargets,
  saved: SavedReply,
  answeredItemId: string | undefined,
): Partial<SavedReply> {
  const base = { answeredItemId: saved.answeredItemId ?? answeredItemId };
  if (targets.isSenderOnly !== true || saved.people !== undefined) return base;
  return { ...base, replyMode: "chosen", people: resolveReplyPeople(targets, saved) };
}

function sendLockedDraft(options: {
  readonly isChat: boolean;
  readonly draftKey: string;
  readonly saved: ReturnType<typeof useSavedReply>;
  readonly people: ReturnType<typeof resolveReplyPeople> | undefined;
  readonly onSend: SendReply;
  readonly onSent: (textInBox: string) => void;
}): Promise<boolean> {
  if (options.isChat) return sendChatText(options.draftKey, options.saved, options.onSend);
  return sendMailReply(options.draftKey, {
    recipients: options.people && toSubmittedRecipients(options.people, options.saved),
    onSend: options.onSend,
    onSent: options.onSent,
  });
}

/**
 * The composer of one conversation, tied to its unfinished text. A mail reply always goes out from
 * the account its thread arrived in.
 */
export function LockedComposerBar(props: LockedComposerBarProps) {
  const { isChat = false, draftKey, replyTargets, onSend, contacts = NO_CONTACTS } = props;
  const internalRef = useRef<HTMLDivElement>(null);
  const boxRef = props.inputRef ?? internalRef;
  const { stay, leaveSoon } = useLeaveAfterSend();
  const [sentCount, setSentCount] = useState(0);
  const { saved, submitting, isAttaching, updateReply, handleFiles } = useReplyDraft(
    draftKey,
    replyTargets,
    props.answeredItemId,
  );
  const { text, attachments } = saved;
  const people = replyTargets && resolveReplyPeople(replyTargets, saved);
  const written = useMemo(
    () => readDraftText({ text, written: saved.written }, isChat ? "plain" : "markdown"),
    [text, saved.written, isChat],
  );
  const hasContent = hasWords(written) || attachments.length > 0;
  const isForNobody =
    people !== undefined && listPeople(people.to, people.cc, people.bcc).length === 0;
  const isBlocked = [props.sendBlocked, submitting, isAttaching, isForNobody].some(Boolean);
  const canSubmit = !isBlocked && hasContent;

  const handleSubmit = (): boolean => {
    if (people !== undefined && isForNobody && hasContent) {
      warnMissingRecipient(people);
      return false;
    }
    if (!canSubmit) return false;
    boxRef.current?.focus();
    stay();
    setSentCount(sentCount + 1);
    const sending = sendLockedDraft({
      isChat,
      draftKey,
      saved,
      people,
      onSend,
      onSent: (textInBox) => leaveSoon(boxRef, textInBox),
    });
    props.onSendStarted?.(sending);
    return true;
  };
  const accepted = findAcceptedFiles(props.accountId);
  const files: ComposerFiles = {
    attached: attachments,
    isAttaching,
    accepted,
    onAttach: (picked) => handleFiles(picked, accepted),
    onChange: (next) => updateReply({ attachments: next }),
  };

  return (
    <div className={props.column ?? CONVERSATION_COLUMN}>
      <MessageComposer
        boxRef={boxRef}
        messageKey={`${draftKey}:${String(sentCount)}`}
        label={props.label}
        placeholder={(!saved.answered && props.placeholder) || "Write a reply"}
        written={written}
        onChange={(next) => updateReply(toDraftText(next))}
        accountId={props.accountId}
        mentionable={findMentionable(props, people)}
        sendKey={isChat ? "enter" : "modifier-enter"}
        allowSend={props.allowSend}
        canSend={canSubmit}
        onSend={handleSubmit}
        onEnableSend={props.onEnableSend}
        onEditLast={hasContent ? undefined : props.onEditLast}
        files={files}
        suggestion={props.suggestion}
        isAnswer={props.isAnswer === true || saved.answered !== undefined}
        top={
          <>
            {props.notice}
            {replyTargets !== undefined && (
              <ReplyPeople
                key={`${draftKey}:${String(sentCount)}`}
                targets={replyTargets}
                reply={saved}
                lockedAccount={props.lockedAccount}
                contacts={contacts}
                isSending={submitting}
                canFollowNewest={props.canFollowNewest ?? true}
                onOpenLines={() =>
                  updateReply(openLinesPatch(replyTargets, saved, props.answeredItemId))
                }
                onChange={updateReply}
                onLeave={() => boxRef.current?.focus()}
                onSend={handleSubmit}
              />
            )}
            {saved.mayHaveBeenSent === true && (
              <p className="px-4 pt-2.5 text-[12.5px] text-danger">{MAY_HAVE_BEEN_SENT}</p>
            )}
          </>
        }
        below={props.signature}
      />
    </div>
  );
}
