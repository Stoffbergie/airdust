import { isGeneratedAddress } from "@airdust/shared/mail/automaticMail";
import {
  type MailAddress,
  parseMailAddresses,
  withoutAddresses,
} from "@airdust/shared/mail/mailAddresses";

import { decodeMimeHeaderWord } from "../../../formats/mimeHeaderWords.ts";
import { getMailReader } from "../../appModules.ts";
import type { MailAuthor } from "../../mail/store/ownMail.ts";

const GROUP_LABEL = /(?<=^|[,;])(?:"(?:\\.|[^"\\])*"|[^"\\,;:<>@()])+:/;
const QUOTED_TEXT = /(?<!\\)"(?:\\.|[^"\\])*"/;
const COMMENT = /(?<!\\)\((?:\\.|[^()\\])*\)/;
const TRAILING_COMMENT = new RegExp(`${COMMENT.source}(?=\\s*(?:[,;]|$))`);
const LABELS_AND_COMMENTS_RE = new RegExp(
  `${GROUP_LABEL.source}|(${QUOTED_TEXT.source})|${TRAILING_COMMENT.source}`,
  "g",
);

const QUOTES_AND_COMMENTS_RE = new RegExp(`${QUOTED_TEXT.source}|${COMMENT.source}`, "g");

/**
 * Finds the colons that belong to a name, as in `Support: Billing <...>`. One before an address
 * without brackets is the end of a group label, and so is one whose group ends in a semicolon.
 */
function findNameColons(header: string): (index: number) => boolean {
  const plain = header.replace(QUOTES_AND_COMMENTS_RE, (text) => "_".repeat(text.length));
  return (index) => {
    const rest = plain.slice(index + 1);
    return /^[^,;<]*</.test(rest) && !/^[^:;]*;/.test(rest);
  };
}

/** Parses one address header, without its group labels and comments, and decodes the names. */
export function headerAddresses(
  headers: ReadonlyMap<string, string>,
  name: string,
): Array<MailAddress> {
  const header = headers.get(name) ?? "";
  const isNameColon = findNameColons(header);
  const list = header.replace(
    LABELS_AND_COMMENTS_RE,
    (match, quoted: string | undefined, start: number) => {
      const isInName = match.endsWith(":") && isNameColon(start + match.length - 1);
      return quoted ?? (isInName ? match : "");
    },
  );
  return parseMailAddresses(list).addresses.map((entry) => ({
    name: decodeMimeHeaderWord(entry.name),
    address: entry.address,
  }));
}

/** Everyone the headers of a message name. */
export interface MailParties {
  readonly sender: MailAddress;
  readonly replyTo: ReadonlyArray<MailAddress>;
  readonly to: ReadonlyArray<MailAddress>;
  readonly cc: ReadonlyArray<MailAddress>;
  readonly isAnswer: boolean;
}

/** Whether an address is among these people. */
export function namesAddress(people: ReadonlyArray<MailAddress>, address: string): boolean {
  return people.some((person) => person.address.toLowerCase() === address.toLowerCase());
}

/** Calls a made-up address to reply to by the name of who sent the mail. */
function nameAfter(sender: MailAddress, { name, address }: MailAddress): MailAddress {
  return { name: name || (isGeneratedAddress(address) ? sender.name : ""), address };
}

/** Reads everyone a message names. The sender may be known when its headers are not. */
export function readMailParties(
  headers: ReadonlyMap<string, string>,
  senderEmail: string,
): MailParties | undefined {
  const sender =
    headerAddresses(headers, "from")[0] ?? parseMailAddresses(senderEmail).addresses[0];
  if (sender === undefined) return undefined;
  return {
    sender,
    replyTo: headerAddresses(headers, "reply-to").map((entry) => nameAfter(sender, entry)),
    to: headerAddresses(headers, "to"),
    cc: headerAddresses(headers, "cc"),
    isAnswer: headers.has("in-reply-to"),
  };
}

/**
 * Who a Reply-To names besides me, as on a website form sent in my name. On a mail I wrote to other
 * people, or as an answer, it only says where they answer me.
 */
export function findAskedFor(
  { sender, replyTo, to, isAnswer }: MailParties,
  own: ReadonlyArray<string>,
  author: MailAuthor,
): Array<MailAddress> {
  const isWrittenToOthers = author === "sent" && (isAnswer || !namesAddress(to, sender.address));
  if (isWrittenToOthers) return [];
  return withoutAddresses(replyTo, author === "sent" ? [...own, sender.address] : own);
}

/** Whether a mail in my name, as from a website form, asks to answer someone else. */
export function isFormForMe(
  mail: {
    readonly messageId: string;
    readonly senderEmail: string;
    readonly author: MailAuthor;
    readonly locateFile: () => string | undefined;
  },
  own: ReadonlySet<string>,
): boolean {
  try {
    const path = mail.locateFile();
    const headers = path && getMailReader().messages.readFile(path, mail.messageId)?.headers;
    const parties = headers && readMailParties(headers, mail.senderEmail);
    return parties ? findAskedFor(parties, [...own], mail.author).length > 0 : false;
  } catch {
    return false;
  }
}
