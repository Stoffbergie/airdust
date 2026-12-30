import { type KeyboardEvent, type ReactNode, type RefObject, useRef } from "react";

import type { WrittenText } from "@airdust/contracts";
import { listPictureIds } from "@airdust/shared/writtenText";

import type { MentionSource } from "../lib/mentions.ts";
import { fileDropHandlers } from "../lib/outgoingFiles.ts";
import type { ComposerFiles } from "../lib/useComposerFiles.ts";
import { useKeptFocus } from "../lib/useKeptFocus.ts";
import { type Mentions, useMentions } from "../lib/useMentions.ts";
import type { SuggestedReply } from "../lib/useSuggestedReply.ts";
import { useWaitingText, type WaitingText } from "../lib/useWaitingText.ts";
import { isWhatsApp } from "../lib/whatsappSending.ts";
import { insertLine } from "../lib/writtenEditing.ts";
import { AttachedFilesRow } from "./AttachedFilesRow.tsx";
import { ComposerBar } from "./ComposerBar.tsx";
import { ComposerTextBox } from "./ComposerTextBox.tsx";
import { useWhatsAppSetupStop } from "./WhatsAppSetupNotice.tsx";

/** Which key sends: Enter in a chat, or Command or Control with Enter in a mail. */
export type SendKey = "enter" | "modifier-enter";

export interface MessageComposerProps {
  readonly boxRef: RefObject<HTMLDivElement | null>;
  /** Changes when another message takes this one's place, whose text undo must not bring back. */
  readonly messageKey: string;
  readonly label: string;
  readonly placeholder: string;
  readonly written: WrittenText;
  readonly onChange: (written: WrittenText) => void;
  /** The account it goes out from. */
  readonly accountId: string | undefined;
  /** Whom the text can name. Nobody in WhatsApp, which tells no one about a name in it. */
  readonly mentionable?: MentionSource | undefined;
  readonly sendKey: SendKey;
  readonly allowSend: boolean;
  readonly canSend: boolean;
  readonly isDisabled?: boolean | undefined;
  readonly onSend: () => void;
  readonly onEnableSend?: (() => void) | undefined;
  /** Arrow up, for as long as there is nothing in the box. */
  readonly onEditLast?: (() => void) | undefined;
  readonly files?: ComposerFiles | undefined;
  readonly suggestion?: SuggestedReply | undefined;
  /** Whether it goes out with a quote of the message it answers. */
  readonly isAnswer?: boolean | undefined;
  /** Whether it quotes that message where the app can, and is a plain text otherwise. */
  readonly mayQuote?: boolean | undefined;
  /** Shown above the text, such as who gets it. */
  readonly top?: ReactNode;
  /** Shown inside the scrolling text area above the editable text. */
  readonly aboveText?: ReactNode;
  /** Shown under the text, such as a signature. */
  readonly below?: ReactNode;
  /** Shows the formatting only while some text is selected. */
  readonly isBrief?: boolean | undefined;
  /** Shown in front of the send button, such as the account a mail goes out from. */
  readonly aside?: ReactNode;
  /** Replaces the send button when another set of actions belongs in its place. */
  readonly actions?: ReactNode;
}

function isSendKey(event: KeyboardEvent, isMail: boolean): boolean {
  return isMail ? event.metaKey || event.ctrlKey : !event.shiftKey;
}

function handleArrowUp(event: KeyboardEvent, onEditLast: (() => void) | undefined): void {
  const hasModifier = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
  if (event.key !== "ArrowUp" || hasModifier || onEditLast === undefined) return;
  event.preventDefault();
  onEditLast();
}

/** Leaves the box, unless something around it takes the key, such as the pane of a thread. */
function leaveUnlessTaken({ nativeEvent }: KeyboardEvent, box: HTMLElement | null): void {
  queueMicrotask(() => {
    if (!nativeEvent.defaultPrevented) box?.blur();
  });
}

/** Whether a key belongs to a picture of the text that is shown large. */
function isInOpenedPicture({ target, currentTarget }: KeyboardEvent): boolean {
  const dialog = target instanceof Element ? target.closest('[role="dialog"]') : null;
  return dialog !== null && currentTarget.contains(dialog);
}

function handleTextKey(
  event: KeyboardEvent,
  props: MessageComposerProps,
  mentions: Mentions,
  waiting: WaitingText | undefined,
): void {
  if (props.isDisabled === true || event.nativeEvent.isComposing) return;
  if (mentions.takeKey(event) || waiting?.takeKey(event) === true) return;
  if (event.key === "Escape") leaveUnlessTaken(event, props.boxRef.current);
  if (event.key !== "Enter") {
    handleArrowUp(event, props.onEditLast);
    return;
  }
  const sends = isSendKey(event, props.sendKey === "modifier-enter");
  if (!sends && !event.shiftKey) return;
  event.preventDefault();
  if (!sends) insertLine();
  else if (!event.repeat) props.onSend();
}

/**
 * The box every message is written in: the text with its formatting, files, and the bar with the
 * send button. It keeps nothing itself. `LockedComposerBar` ties it to a saved reply or chat text.
 */
export function MessageComposer(props: MessageComposerProps) {
  const { boxRef, files } = props;
  const areaRef = useRef<HTMLDivElement>(null);
  useKeptFocus(areaRef, boxRef);
  const mentionable = isWhatsApp(props.accountId) ? undefined : props.mentionable;
  const mentions = useMentions(boxRef, mentionable);
  const waiting = useWaitingText(boxRef, props.written, props.suggestion);
  const setup = useWhatsAppSetupStop(props);
  const placedIds = new Set(listPictureIds(props.written));
  const listed = files?.attached.filter(({ id }) => !placedIds.has(id)) ?? [];
  const handleSend = () => {
    if (!props.canSend || !setup.stopsSend()) props.onSend();
  };
  const activeMentions = mentionable === undefined ? undefined : mentions;
  return (
    <div
      ref={areaRef}
      className="@container flex max-h-full min-h-0 flex-col overflow-hidden rounded-[16px] bg-[var(--composer-bg)]"
      {...(files !== undefined && fileDropHandlers(files.onAttach))}
    >
      <div className="min-h-0 flex-1 overflow-y-auto">
        {props.top}
        {setup.notice}
        <div
          className={`overflow-y-auto ${placedIds.size > 0 ? "max-h-[min(440px,50vh)]" : "max-h-[240px]"}`}
          onKeyDown={(event) => {
            if (isInOpenedPicture(event)) return;
            handleTextKey(event, { ...props, onSend: handleSend }, mentions, waiting);
          }}
        >
          {props.aboveText}
          <ComposerTextBox
            key={props.messageKey}
            takesFiles={files !== undefined}
            placesPictures={files?.placesPictures}
            isDisabled={props.isDisabled}
            boxRef={boxRef}
            mentions={activeMentions}
            label={props.label}
            placeholder={props.placeholder}
            waiting={waiting}
            written={props.written}
            accountId={props.accountId}
            onChange={props.onChange}
            className="px-4 pt-2.5 pb-3"
          />
        </div>
        <div className="px-4 pb-3 empty:hidden">
          {props.below}
          {files !== undefined && (listed.length > 0 || files.isAttaching) && (
            <AttachedFilesRow
              files={listed}
              isAttaching={files.isAttaching}
              onChange={(left) => {
                const placed = files.attached.filter(({ id }) => placedIds.has(id));
                files.onChange([...placed, ...left]);
              }}
            />
          )}
        </div>
      </div>
      <ComposerBar
        boxRef={boxRef}
        mentions={activeMentions}
        allowSend={props.allowSend}
        canSend={props.canSend}
        accountId={props.accountId}
        isDisabled={props.isDisabled}
        setupOffer={setup.offer}
        acceptedFiles={files?.accepted}
        onAttachFiles={files?.onAttach}
        onEnableSend={props.onEnableSend}
        onSend={handleSend}
        isBrief={props.isBrief}
        aside={props.aside}
        actions={props.actions}
      />
    </div>
  );
}
