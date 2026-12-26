import type { InboxPlace, MailMoveFolder } from "@airdust/contracts";

import type { MailTargetFolder } from "../../store/MailWritebackQueue.ts";
import { mailboxPathText } from "./appleScriptText.ts";
import { type CatalogMailbox, isContainerMailbox, isGmailAccount } from "./mailboxCatalog.ts";
import { parseMailboxUrlForScript } from "./mailEnvelopeLookup.ts";
import { type AccountMailboxes, readAccountMailboxes, type ThreadPerson } from "./mailFolders.ts";

const MAX_NAME_LENGTH = 120;

/** Why a mail in a Gmail account cannot go to a folder. */
export const GMAIL_REFUSAL = "Airdust cannot move Gmail to a label yet";

function isUserFolder(mailbox: CatalogMailbox): boolean {
  const hasRoom = mailbox.role === "mailbox" || mailbox.role === "archive";
  return hasRoom && !isContainerMailbox(mailbox);
}

/** The folder's own name and those it is in. The catalog leaves out an ending such as `.mbox`. */
function folderPathInMail(mailbox: CatalogMailbox): ReadonlyArray<string> {
  return parseMailboxUrlForScript(mailbox.url)?.mailboxPath ?? mailbox.path;
}

function readMovableAccount(
  accountId: string,
  people: ReadonlyArray<ThreadPerson>,
): AccountMailboxes {
  const account = readAccountMailboxes(accountId, people);
  if (isGmailAccount(account.mailboxes)) {
    throw new Error(GMAIL_REFUSAL);
  }
  return account;
}

/** Lists the folders of an account that mail can go to, the ones these people are in first. */
export function readMoveFolders(
  accountId: string,
  people: ReadonlyArray<ThreadPerson>,
): Array<MailMoveFolder> {
  const { mailboxes, familiar } = readMovableAccount(accountId, people);
  return mailboxes
    .filter(isUserFolder)
    .map((mailbox) => ({
      id: mailbox.url,
      name: folderPathInMail(mailbox).join(" / "),
      familiar: familiar.get(mailbox.rowId),
    }))
    .sort(
      (a, b) => (b.familiar?.count ?? 0) - (a.familiar?.count ?? 0) || a.name.localeCompare(b.name),
    );
}

function toTargetFolder(mailbox: CatalogMailbox | undefined): MailTargetFolder {
  if (mailbox === undefined || !isUserFolder(mailbox)) {
    throw new Error("That folder is no longer in Apple Mail");
  }
  const path = folderPathInMail(mailbox);
  return { name: path.join(" / "), path, isNew: false };
}

/** Finds a folder of the account by its id. */
export function findMoveFolder(accountId: string, folderId: string): MailTargetFolder {
  const { mailboxes } = readMovableAccount(accountId, []);
  return toTargetFolder(mailboxes.find((mailbox) => mailbox.url === folderId));
}

/** Names a new folder of the account, or finds the one that has that name already. */
export function nameMoveFolder(accountId: string, rawName: string): MailTargetFolder {
  const name = rawName.replace(/\s+/g, " ").trim();
  if (name === "") throw new Error("Give the folder a name");
  if (name.includes("/")) throw new Error("A folder name cannot have a slash in it");
  if (name.length > MAX_NAME_LENGTH) throw new Error("That folder name is too long");
  const wanted = name.normalize("NFC").toLowerCase();
  const existing = readMovableAccount(accountId, []).mailboxes.find(
    (mailbox) => folderPathInMail(mailbox).join("/").normalize("NFC").toLowerCase() === wanted,
  );
  if (existing === undefined) return { name, path: [name], isNew: true };
  if (!isUserFolder(existing)) throw new Error(`Apple Mail uses ${name} for something else`);
  return toTargetFolder(existing);
}

/** Finds the folder a cancelled move was for, unless it is gone. One that was new can be made. */
export function findMoveFolderAt(
  accountId: string,
  { path, isNew }: NonNullable<InboxPlace["folder"]>,
): MailTargetFolder | undefined {
  const existing = readMovableAccount(accountId, []).mailboxes.find(
    (mailbox) => mailboxPathText(folderPathInMail(mailbox)) === mailboxPathText(path),
  );
  if (existing !== undefined) return isUserFolder(existing) ? toTargetFolder(existing) : undefined;
  const [name] = path;
  return isNew && name !== undefined ? nameMoveFolder(accountId, name) : undefined;
}
