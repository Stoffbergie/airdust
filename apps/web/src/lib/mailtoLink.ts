import { formatMailAddresses, parseMailAddresses } from "@airdust/shared/mailAddresses";
import { readPlainText, toPlainText } from "@airdust/shared/writtenText";

import { EMPTY_EMAIL_DRAFT, type EmailDraft } from "./composeHelpers.ts";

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
  return text.replace(/[\p{Cc}\s]+/gu, " ").trim();
}

/** Leaves out names, because a link could call an address anything. */
function readRecipients(lists: ReadonlyArray<string>): string {
  const { addresses, invalid } = parseMailAddresses(toOneLine(lists.join(",")));
  const known = formatMailAddresses(addresses.map(({ address }) => ({ name: "", address })));
  return [known, ...invalid].filter((entry) => entry !== "").join(", ");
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
