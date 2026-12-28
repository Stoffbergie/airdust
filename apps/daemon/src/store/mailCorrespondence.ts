import type { DatabaseSync } from "node:sqlite";

import type { MailPerson, MailThreadMessage } from "@airdust/contracts";
import { nameMailbox } from "@airdust/shared/automaticMail";

import type { MailConversation } from "../adapters/mail/mailConversation.ts";
import type { MailRecipients } from "../adapters/mail/mailFolderEnvelope.ts";
import { personMeta } from "../adapters/mail/mailSyncHelpers.ts";
import { isFormForMe } from "../outbox/mailParties.ts";
import type { HydratedMailBody } from "./MailBodyHydrator.ts";
import { type MailAuthor, queryOwnMailAddresses, resolveMailAuthor } from "./ownMail.ts";

/** Whose mail a message is, and who Apple Mail's index says it went to. */
export interface MailCorrespondence {
  readonly author: MailAuthor;
  /** Whether the user wrote it. Until its text is shown, a website form in their name counts too. */
  readonly isOwn: (isShown: boolean, resolved?: MailRecipients) => boolean;
  readonly recipients?: MailRecipients | undefined;
  readonly ownAddresses: ReadonlySet<string>;
}

/**
 * Whether the user wrote a mail, and not a website form in their name. Only a mail that went to the
 * user can be such a form, and only then is its file read.
 */
export function isWrittenByMe(
  mail: Parameters<typeof isFormForMe>[0],
  recipients: MailRecipients | undefined,
  ownAddresses: ReadonlySet<string>,
): boolean {
  if (mail.author === "someone-else") return false;
  const sender = mail.senderEmail.toLowerCase();
  const isToMe = recipients?.to.some((entry) => {
    const { email, isMe } = toMailPerson(entry, ownAddresses);
    return isMe || email.toLowerCase() === sender;
  });
  return isToMe !== true || !isFormForMe(mail, ownAddresses);
}

/** Tells of each message of an account's conversation whose it is and who got it. */
export function matchCorrespondence(
  db: DatabaseSync,
  accountId: string,
  { messages, recipients }: Pick<MailConversation, "messages" | "recipients">,
) {
  const accountAddresses = queryOwnMailAddresses(db, accountId);
  const ownAddresses = queryOwnMailAddresses(db);
  const sentMails = messages.filter((live) => live.inSent);
  return (mail: {
    readonly identity: string;
    readonly messageId: string;
    readonly senderEmail: string;
    readonly locateFile: () => string | undefined;
    /** Whether only Apple Mail has it. Then somebody else's mail can share the id of a sent one. */
    readonly isUnstored: boolean;
  }): MailCorrespondence => {
    const { senderEmail } = mail;
    const inSent = sentMails.some(
      (sent) =>
        sent.rfcMessageId === mail.messageId &&
        (!mail.isUnstored || sent.senderEmail.toLowerCase() === senderEmail.toLowerCase()),
    );
    const author = resolveMailAuthor({ senderEmail, inSent }, accountAddresses, ownAddresses);
    const wentTo = recipients.get(mail.identity);
    return {
      author,
      isOwn: (isShown, resolved) =>
        isShown
          ? isWrittenByMe({ ...mail, author }, resolved ?? wentTo, ownAddresses)
          : author !== "someone-else",
      recipients: wentTo,
      ownAddresses,
    };
  };
}

function toMailPerson(written: string, ownAddresses: ReadonlySet<string>): MailPerson {
  const [, writtenName = "", bracketed = written] = /^(.*)<([^<>]*)>$/s.exec(written) ?? [];
  const email = bracketed.trim();
  const name = nameMailbox(writtenName.trim(), email);
  return {
    name,
    email,
    initials: personMeta(email, name, false).initials,
    isMe: ownAddresses.has(email.toLowerCase()),
  };
}

/** Writes somebody as `Name <address>`, or as the bare address when that is all there is. */
export function writeMailPerson({ name, email }: MailPerson): string {
  return name === email ? email : `${name} <${email}>`;
}

function toMailPeople(
  written: ReadonlyArray<string>,
  ownAddresses: ReadonlySet<string>,
): Array<MailPerson> {
  const people = new Map<string, MailPerson>();
  for (const entry of written) {
    const person = toMailPerson(entry, ownAddresses);
    const key = person.email.toLowerCase();
    if (!people.has(key)) people.set(key, person);
  }
  return [...people.values()];
}

/** Says who wrote a message and who got it: as its file has it, or else as Apple Mail's index has. */
export function describeCorrespondence(
  body: HydratedMailBody,
  { isOwn, recipients, ownAddresses }: MailCorrespondence,
): Pick<MailThreadMessage, "isOwn" | "to" | "cc"> {
  const written = { to: body.toList, cc: body.ccList };
  const isWritten = written.to.length + written.cc.length > 0;
  const { to, cc } = isWritten ? written : (recipients ?? written);
  return {
    isOwn: isOwn(!body.isDeferred, { to, cc }),
    to: toMailPeople(to, ownAddresses),
    cc: toMailPeople(cc, ownAddresses),
  };
}
