import { readTypedRecipients } from "@airdust/shared/mail/mailAddresses";
import { readPlainText, toPlainText } from "@airdust/shared/writing/writtenText";

import { EMPTY_EMAIL_DRAFT, type EmailDraft } from "../writing/drafts/composeHelpers.ts";

const MAILTO_PATTERN = /^mailto:([^?#]*)(?:\?([^#]*))?/i;

/** Reads `%20` and the like. A plus sign is a plus sign, and a broken code stays as it is. */
function decodePart(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

function toOneLine(text: string): string {
  return text.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").trim();
}

/** Leaves out names, because a link could call an address anything. What is unclear stays as it is. */
function readRecipients(lists: ReadonlyArray<string>): string {
  return readTypedRecipients(toOneLine(lists.join(",")))
    .map(({ raw, person }) => person?.address ?? raw)
    .join(", ");
}

/**
 * Reads the email a `mailto:` link asks for, or returns undefined for any other link. Any page can
 * make one, so only the people, the subject and the body count, all as plain text.
 */
export function readMailtoLink(link: string): EmailDraft | undefined {
  const [match, people = "", query = ""] = MAILTO_PATTERN.exec(link) ?? [];
  if (match === undefined) return undefined;
  const fields = query.split("&").map((field) => {
    const [name = "", ...value] = field.split("=");
    return { name: decodePart(name).toLowerCase(), value: decodePart(value.join("=")) };
  });
  const valuesOf = (wanted: string) =>
    fields.filter(({ name }) => name === wanted).map(({ value }) => value);
  const written = readPlainText(valuesOf("body").join("\n"));
  const body = toPlainText(written);
  return {
    ...EMPTY_EMAIL_DRAFT,
    target: readRecipients([decodePart(people), ...valuesOf("to")]),
    cc: readRecipients(valuesOf("cc")),
    bcc: readRecipients(valuesOf("bcc")),
    subject: toOneLine(valuesOf("subject").join(" ")),
    body,
    written: body === "" ? undefined : written,
  };
}
