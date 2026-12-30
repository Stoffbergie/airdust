import type { RefObject } from "react";

import { isAttaching } from "../draftActivity.ts";
import { focusWithRing } from "../focusRings.ts";
import type { PickedFile } from "../outgoingFiles.ts";
import { removeSavedEmail, type SavedEmail } from "../savedDrafts.ts";
import { openChat } from "../search/openSearchResult.ts";
import type { useAirdustWorkspace } from "../useAirdustWorkspace.ts";
import { useNewMessage } from "../useNewMessage.ts";
import type { NewMessage } from "../useOpenOverMail.ts";
import type { AccountSummary } from "../workspaceTypes.ts";
import { type Everyone, useEveryone } from "./directory.ts";
import { hasWrittenAnything, toDraftRecipients } from "./draftRecipients.ts";
import { lacksPictures } from "./messageFiles.ts";
import type { Recipient } from "./recipients.ts";
import { useRecipients } from "./useRecipients.ts";
import { beginsChat, type ChatPlace, needsNewChat, useSendChat } from "./useSendChat.ts";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

/** Closes the window. Who it was for is not worth keeping when nothing was written to them. */
function closeDraft(draft: SavedEmail, onClose: () => void): void {
  if (!hasWrittenAnything(draft) && !isAttaching(draft.id)) removeSavedEmail(draft.id);
  onClose();
}

function useMailDraft(
  ws: Workspace,
  newMessage: NewMessage,
  mail: {
    readonly mailAccounts: ReadonlyArray<AccountSummary>;
    readonly senderRef: RefObject<HTMLButtonElement | null>;
  },
) {
  return useNewMessage({
    start: { mailAccounts: mail.mailAccounts, accountId: newMessage.shownAccountId ?? null },
    opened: newMessage.email,
    onStageEmail: ws.stageNewMail,
    onOpenMail: (inboxId) => ws.navigateTo("inbox", inboxId),
    onBindEmail: (email) => ws.bindNewMessageEmail(newMessage.sessionId, email),
    onClose: () => ws.closeNewMessage(newMessage),
    onAskAccount: () => focusWithRing(mail.senderRef.current),
  });
}

function isReadyForChat(
  message: Pick<ReturnType<typeof useMailDraft>, "hasContent" | "isSending" | "isAttaching">,
  place: ChatPlace | undefined,
  allowSend: boolean,
): boolean {
  if (place === undefined || place.everyone.state !== "loaded") return false;
  if (!message.hasContent || message.isSending || message.isAttaching) return false;
  return allowSend || !needsNewChat(place);
}

function isWrong(person: Recipient): boolean {
  return person.isWrong === true;
}

/** Everything a new message is made of: who it is for, by which way, what it says, and sending it. */
export function useMessageDraft(
  ws: Workspace,
  newMessage: NewMessage,
  senderRef: RefObject<HTMLButtonElement | null>,
) {
  const mailAccounts = ws.accounts.filter(({ source, enabled }) => source === "mail" && enabled);
  const everyone: Everyone = useEveryone(ws.contacts, mailAccounts.length > 0);
  const mail = useMailDraft(ws, newMessage, { mailAccounts, senderRef });
  const { draft } = mail;
  const close = () => ws.closeNewMessage(newMessage);
  const chat = useSendChat({
    isKnownChat: (chatId) => [...ws.channels, ...ws.directMessages].some(({ id }) => id === chatId),
    onRefreshSnapshot: ws.refreshSnapshot,
    onSendChatMessage: ws.stageChatMessage,
    onSent: (chatId) => {
      close();
      openChat(ws, chatId);
    },
  });
  const recipients = useRecipients({
    draft,
    startWith: newMessage.person,
    everyone,
    onChange: (patch) => {
      chat.clearError();
      mail.update(patch);
    },
  });
  const { people, way } = recipients;
  const sentTo = people.length === 0 ? {} : toDraftRecipients(people, way);
  const allowSend = ws.snapshot?.allowSend ?? false;
  const place = way?.kind === "chat" ? { everyone, people, way } : undefined;
  const isUnknown = place?.everyone.state === "failed";
  const hasWrongFile = place !== undefined && lacksPictures(draft.attachments, place.way.key);
  const isChatReady = !hasWrongFile && isReadyForChat(mail, place, allowSend);
  const isMailReady = way?.kind === "mail" && mail.canSend && !people.some(isWrong);
  return {
    ...mail,
    ...recipients,
    everyone,
    mailAccounts,
    allowSend,
    hasWrongFile,
    isFirst: place !== undefined && beginsChat(place),
    error:
      chat.error ??
      (isUnknown ? { text: "Could not load people. Close this and try again." } : undefined),
    canSend: isChatReady || isMailReady,
    /** Keeps who it is for with every change, also when nobody was picked by hand. */
    update: (patch: Partial<SavedEmail>) => mail.update({ ...patch, ...sentTo }),
    attach: (files: ReadonlyArray<PickedFile>) => mail.attach(files, sentTo),
    send: () => {
      if (isMailReady) mail.send();
      else if (isChatReady && place !== undefined) chat.send(draft, place);
    },
    /** Stays open while it is handed over, as it is not known yet whether that works. */
    close: () => {
      if (!mail.isSending) closeDraft(draft, close);
    },
  };
}
