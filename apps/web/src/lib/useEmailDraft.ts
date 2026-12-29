import { useState } from "react";

import { EMPTY_EMAIL_DRAFT, INITIAL_EMAIL_DRAFT } from "./composeHelpers.ts";
import { wasEmailRemoved } from "./draftActivity.ts";
import { readRaw, writeRaw } from "./draftStorage.ts";
import { useMailSignature } from "./mailSignature.ts";
import { attachFiles, type PickedFile } from "./outgoingFiles.ts";
import {
  addFilesToEmail,
  latestSavedEmail,
  newDraftId,
  pruneEmptyEmail,
  readSavedEmail,
  type SavedEmail,
  saveEmail,
  useSavedEmail,
} from "./savedDrafts.ts";
import { isInboxListShown } from "./workspaceSlices.ts";
import type { AccountSummary, MailFolderSelection, NavSection } from "./workspaceTypes.ts";

const LAST_FROM_KEY = "last-from";

/**
 * The mailbox a new email starts from: the one on screen or used last. With several and neither,
 * nobody is guessed. An earlier version kept the address of the one used last.
 */
export function chooseFirstSender(
  mailAccounts: ReadonlyArray<AccountSummary>,
  shownAccountId: string | null,
): AccountSummary | undefined {
  const last = readRaw(LAST_FROM_KEY);
  return (
    mailAccounts.find((account) => account.id === shownAccountId) ??
    mailAccounts.find((account) => account.id === last || account.address === last) ??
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

export function rememberSender(accountId: string): void {
  writeRaw(LAST_FROM_KEY, accountId);
}

/** Where a new email starts from. */
export interface EmailStart {
  readonly daemonMode: "live" | "local-fixtures";
  readonly mailAccounts: ReadonlyArray<AccountSummary>;
  /** The account whose mail is on screen. */
  readonly accountId: string | null;
}

/**
 * Starts an email from the account on screen or used last. With several and neither, nobody is
 * guessed.
 */
export function createEmailDraft({ daemonMode, mailAccounts, accountId }: EmailStart): SavedEmail {
  const sender = chooseFirstSender(mailAccounts, accountId);
  return {
    ...(daemonMode === "local-fixtures" ? INITIAL_EMAIL_DRAFT : EMPTY_EMAIL_DRAFT),
    id: newDraftId("email"),
    fromAccountId: sender?.id,
  };
}

/** The new email on screen: the one asked for as it was last saved, the last one, or a fresh one. */
export function useEmailDraft(start: EmailStart, opened: SavedEmail | undefined) {
  const [written, setWritten] = useState(() => {
    if (opened !== undefined) {
      const saved = readSavedEmail(opened.id);
      if (saved !== undefined) return saved;
      if (!wasEmailRemoved(opened.id)) return opened;
      const fresh = createEmailDraft({ ...start, daemonMode: "live" });
      return {
        ...fresh,
        ...(opened.fromAccountId !== undefined && { fromAccountId: opened.fromAccountId }),
        ...(opened.withSignature !== undefined && { withSignature: opened.withSignature }),
      };
    }
    return latestSavedEmail() ?? createEmailDraft(start);
  });
  const { id } = written;
  const saved = useSavedEmail(id);
  const [isReopened] = useState(saved !== undefined);
  const attachments = saved?.attachments ?? written.attachments;
  const draft = { ...written, attachments };
  const sender = start.mailAccounts.find((account) =>
    draft.fromAccountId === undefined
      ? account.address === draft.fromAddress
      : account.id === draft.fromAccountId,
  );
  return {
    draft,
    sender,
    signature: useMailSignature(sender?.id),
    /** Whether it was started before, so that another one can be started instead. */
    isReopened,
    update: (patch: Partial<SavedEmail>) => {
      const next = { ...draft, ...patch };
      setWritten(next);
      saveEmail(next);
    },
    attach: (files: ReadonlyArray<PickedFile>) =>
      void attachFiles(draft, files, {
        keepDraft: () => saveEmail(draft),
        addFiles: (added) => addFilesToEmail(id, added),
        onDone: () => pruneEmptyEmail(id),
      }),
  };
}
