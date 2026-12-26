import { type KeyboardEvent, type RefObject, useEffect, useRef, useState } from "react";

import { focusWithRing } from "../lib/focusRings.ts";
import { MAY_HAVE_BEEN_SENT } from "../lib/heldMailActions.ts";
import { useNewMessageHints } from "../lib/newMessageHints.ts";
import { fileDropHandlers } from "../lib/outgoingFiles.ts";
import { listMentionable } from "../lib/replyPeople.ts";
import type { SavedEmail } from "../lib/savedDrafts.ts";
import { createEmailDraft, type EmailStart } from "../lib/useEmailDraft.ts";
import { useMentions } from "../lib/useMentions.ts";
import { useNewMessage } from "../lib/useNewMessage.ts";
import type { StageNewMailInput } from "../lib/workspaceActions.ts";
import type { AccountSummary, ContactSuggestionView } from "../lib/workspaceTypes.ts";
import { ComposerBar } from "./ComposerBar.tsx";
import { NewMessageFields } from "./NewMessageFields.tsx";
import { NewMessageHeader } from "./NewMessageHeader.tsx";
import { NewMessageText } from "./NewMessageText.tsx";

interface NewMessagePageProps {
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
  readonly focusCount?: number | undefined;
}

/** The first line that still needs filling in, where the keyboard starts. */
function findFirstEmpty({ subject, target }: SavedEmail): "subject" | "target" | "body" {
  if (subject === "") return "subject";
  return target === "" ? "target" : "body";
}

function focusIfVisible(target: HTMLElement | null): boolean {
  if (target === null || !target.isConnected || target.closest("[hidden], .hidden") !== null) {
    return false;
  }
  target.focus();
  return document.activeElement === target;
}

/** Gives the keyboard back to what opened the page once it is gone. */
function useReturnedFocus(): void {
  const [opener] = useState<HTMLElement | null>(() =>
    document.activeElement instanceof HTMLElement && document.activeElement !== document.body
      ? document.activeElement
      : null,
  );
  useEffect(
    () => () => {
      const isLost = document.activeElement === null || document.activeElement === document.body;
      if (!isLost || focusIfVisible(opener)) return;
      const fallback = document.querySelector<HTMLElement>(
        "main:not([aria-label='New message']) button:not(:disabled), main:not([aria-label='New message']) [tabindex]:not([tabindex='-1']), aside button:not(:disabled)",
      );
      focusIfVisible(fallback);
    },
    [opener],
  );
}

function hasVisibleOverlay(): boolean {
  return [
    ...document.querySelectorAll(
      "dialog[open], [role='dialog'], [role='alertdialog'], [role='menu'], [role='listbox']",
    ),
  ].some((node) => node.closest("[hidden], .hidden") === null);
}

function useWindowEscape(mainRef: RefObject<HTMLElement | null>, onClose: () => void): void {
  useEffect(() => {
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      if (event.target instanceof Node && mainRef.current?.contains(event.target)) return;
      if (hasVisibleOverlay()) return;
      onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [mainRef, onClose]);
}

function isFocusStranded(): boolean {
  const active = document.activeElement;
  return active === null || active === document.body || active === document.documentElement;
}

function useInitialFieldFocus(
  mainRef: RefObject<HTMLElement | null>,
  targetRef: RefObject<HTMLElement | null>,
  isSending: boolean,
  focusCount = 0,
): void {
  const wasSendingRef = useRef(isSending);
  const lastFocusCountRef = useRef(focusCount);
  useEffect(() => {
    const justFinishedSending = wasSendingRef.current && !isSending;
    const wasRefocused = focusCount !== lastFocusCountRef.current;
    wasSendingRef.current = isSending;
    lastFocusCountRef.current = focusCount;
    if (isSending) return undefined;
    const focusField = () => {
      if (mainRef.current?.contains(document.activeElement) === true) return;
      targetRef.current?.focus();
    };
    if (justFinishedSending && !wasRefocused) {
      if (isFocusStranded()) focusField();
      return undefined;
    }
    focusField();
    const frame = window.requestAnimationFrame(() => {
      if (mainRef.current !== null && !mainRef.current.contains(document.activeElement)) {
        focusField();
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [mainRef, targetRef, isSending, focusCount]);
}

/** The page a new mail is written on, in the place of the open one. It keeps what is unfinished. */
export function NewMessagePage(props: NewMessagePageProps) {
  const { contacts, onClose } = props;
  const mailAccounts = props.accounts.filter(({ source, enabled }) => source === "mail" && enabled);
  const start = { daemonMode: props.daemonMode, mailAccounts, accountId: props.accountId };
  const mainRef = useRef<HTMLElement>(null);
  const accountsRef = useRef<HTMLDivElement>(null);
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
    onAskAccount: () =>
      focusWithRing(accountsRef.current?.querySelector<HTMLElement>("[role=radio]") ?? null),
  });
  const { draft, sender, isSending } = message;
  const hints = useNewMessageHints(sender?.id, draft, props.revision);
  const mentions = useMentions(boxRef, {
    people: listMentionable({ to: draft.target, cc: draft.cc }, contacts, sender?.address),
  });
  useReturnedFocus();
  const [firstEmpty] = useState(() => findFirstEmpty(draft));
  const initialFieldRef = { subject: subjectRef, target: targetRef, body: boxRef }[firstEmpty];
  useInitialFieldFocus(mainRef, initialFieldRef, isSending, props.focusCount);
  useWindowEscape(mainRef, onClose);

  const handleKeyDown = (event: KeyboardEvent) => {
    const isInPopover = !event.currentTarget.contains(event.target as Node);
    if (isInPopover || event.defaultPrevented || event.nativeEvent.isComposing) return;
    if (event.key === "Escape") onClose();
    if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
    event.preventDefault();
    if (!event.repeat) message.send();
  };
  return (
    <main
      ref={mainRef}
      aria-label="New message"
      className="airdust-sheet-canvas @container flex min-w-0 flex-col overflow-hidden"
      onKeyDown={handleKeyDown}
      {...fileDropHandlers(message.attach)}
    >
      <fieldset disabled={isSending} className="contents">
        <NewMessageHeader
          mailAccounts={mailAccounts}
          accountId={sender?.id}
          accountsRef={accountsRef}
          onChangeAccount={(fromAccountId) => message.update({ fromAccountId })}
          onDiscard={message.discard}
          onClose={onClose}
          onStartAnother={
            message.isReopened
              ? () => props.onStartAnother(createEmailDraft({ ...start, daemonMode: "live" }))
              : undefined
          }
        />
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          {draft.mayHaveBeenSent === true && (
            <p className="px-6 pt-4 text-[13px] text-danger">{MAY_HAVE_BEEN_SENT}</p>
          )}
          <NewMessageFields
            email={draft}
            hints={hints}
            contacts={contacts}
            subjectRef={subjectRef}
            targetRef={targetRef}
            onChange={message.update}
            onOpenGoing={message.openGoing}
          />
          <NewMessageText
            boxRef={boxRef}
            mentions={mentions}
            email={draft}
            written={message.written}
            accountId={sender?.id}
            signature={message.signature}
            isSending={isSending}
            isAttaching={message.isAttaching}
            onChange={message.update}
          />
        </div>
        <div className="airdust-message-box shrink-0 px-2.5 pt-1 pb-2">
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
    </main>
  );
}
