import { useState } from "react";

import { isInboxListShown } from "../../../workspace/workspaceSlices.ts";
import type {
  AccountSummary,
  MailFolderSelection,
  NavSection,
} from "../../../workspace/workspaceTypes.ts";
import { attachFiles, type PickedFile } from "../../files/outgoingFiles.ts";
import { useMailSignature } from "../../mail/reply/mailSignature.ts";
import { EMPTY_EMAIL_DRAFT } from "./composeHelpers.ts";
import { wasEmailRemoved } from "./draftActivity.ts";
import {
  addFilesToEmail,
  newDraftId,
  pruneEmptyEmail,
  readSavedEmail,
  type SavedEmail,
  saveEmail,
  useSavedEmail,
} from "./savedDrafts.ts";

/**
 * The mailbox a new email starts from: the one on screen, or the only one there is. Otherwise the
 * person chooses, as the one used last can be of another company.
 */
export function chooseFirstSender(
  mailAccounts: ReadonlyArray<AccountSummary>,
  shownAccountId: string | null,
): AccountSummary | undefined {
  return (
    mailAccounts.find((account) => account.id === shownAccountId) ??
    (mailAccounts.length === 1 ? mailAccounts[0] : undefined)
  );
}

/** What the inbox can be narrowed to. */
export interface ShownMail {
  readonly section: NavSection;
  readonly activeMailFolder: MailFolderSelection | null;
  readonly accountFilter: string | null;
}

/** The account whose mail is on screen, which a new email is written from. */
export function findOpenAccount({
  section,
  activeMailFolder,
  accountFilter,
}: ShownMail): string | null {
  return isInboxListShown(section) ? (activeMailFolder?.accountId ?? accountFilter) : null;
}

/** The mailbox an email starts from, chosen among the mail accounts that are on. */
export function pickMailSenderId(
  accounts: ReadonlyArray<AccountSummary>,
  shownAccountId: string | null,
): string | undefined {
  const mailAccounts = accounts.filter((account) => account.source === "mail" && account.enabled);
  return chooseFirstSender(mailAccounts, shownAccountId)?.id;
}

/** Where a new email starts from. */
export interface EmailStart {
  readonly mailAccounts: ReadonlyArray<AccountSummary>;
  /** The account whose mail is on screen. */
  readonly accountId: string | null;
}

/** Starts an email from the account on screen. With several and none on screen nobody is guessed. */
function createEmailDraft({ mailAccounts, accountId }: EmailStart): SavedEmail {
  const sender = chooseFirstSender(mailAccounts, accountId);
  return {
    ...EMPTY_EMAIL_DRAFT,
    id: newDraftId("email"),
    fromAccountId: sender?.id,
  };
}

/** The new email on screen: the one asked for as it was last saved, or a fresh one. */
export function useEmailDraft(start: EmailStart, opened: SavedEmail | undefined) {
  const [written, setWritten] = useState(() => {
    if (opened !== undefined) {
      const saved = readSavedEmail(opened.id);
      if (saved !== undefined) return saved;
      if (!wasEmailRemoved(opened.id)) return opened;
      const fresh = createEmailDraft(start);
      return {
        ...fresh,
        ...(opened.fromAccountId !== undefined && { fromAccountId: opened.fromAccountId }),
        ...(opened.withSignature !== undefined && { withSignature: opened.withSignature }),
      };
    }
    return createEmailDraft(start);
  });
  const { id } = written;
  const saved = useSavedEmail(id);
  const attachments = saved?.attachments ?? written.attachments;
  const draft = { ...written, attachments };
  const sender = start.mailAccounts.find((account) =>
    draft.fromAccountId === undefined
      ? account.address === draft.fromAddress
      : account.id === draft.fromAccountId,
  );
  const update = (patch: Partial<SavedEmail>) => {
    const next = { ...draft, ...patch };
    setWritten(next);
    saveEmail(next);
  };
  return {
    draft,
    sender,
    signature: useMailSignature(sender?.id),
    update,
    /** Adds files, and keeps the email they are for with what is given about it. */
    attach: (files: ReadonlyArray<PickedFile>, patch: Partial<SavedEmail>) =>
      void attachFiles(draft, files, {
        keepDraft: () => update(patch),
        addFiles: (added) => addFilesToEmail(id, added),
        onDone: () => pruneEmptyEmail(id),
      }),
  };
}
