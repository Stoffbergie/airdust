const RECIPIENT = String.raw`(?:"(?:\\.|[^"\\])*"|[^,;"])*`;
const COMPLETED_RECIPIENTS_RE = new RegExp(`^(?:${RECIPIENT}[,;])*\\s*`);
const LAST_RECIPIENT_RE = /[^,;\s][^,;]*[,;]\s*$/;
const RECIPIENT_RE = new RegExp(`^${RECIPIENT}`);

/** What a recipient field holds after an edit, and where its cursor goes. */
export interface RecipientEdit {
  readonly value: string;
  readonly cursor: number;
}

/** The recipient the cursor is in: everything between the commas outside quotes around it. */
function findRecipient(
  value: string,
  cursor: number,
): { readonly before: string; readonly typed: string; readonly after: string } {
  const before = COMPLETED_RECIPIENTS_RE.exec(value.slice(0, cursor))?.[0] ?? "";
  const rest = value.slice(before.length);
  const typed = RECIPIENT_RE.exec(rest)?.[0] || rest;
  return { before, typed, after: rest.slice(typed.length).replace(/^[,;]\s*/, "") };
}

/** Returns what was typed of the recipient the cursor is in. */
export function currentRecipientQuery(value: string, cursor: number): string {
  return findRecipient(value, cursor).typed.trim().toLowerCase();
}

/** Leaves out the start of a name with a comma in it, such as "Doe, Ja" for "Doe, Jane". */
function dropStartOfName(before: string, typed: string, name: string): string {
  const start = before.search(LAST_RECIPIENT_RE);
  if (start === -1) return before;
  const written = `${before.slice(start)}${typed}`.trim().toLowerCase();
  return name.toLowerCase().startsWith(written) ? before.slice(0, start) : before;
}

/** Replaces the recipient the cursor is in with the chosen contact, keeping the others. */
export function completeRecipient(
  value: string,
  cursor: number,
  contact: { readonly name: string; readonly email: string },
): RecipientEdit {
  const { before, typed, after } = findRecipient(value, cursor);
  const name = /[",;<>()@]/.test(contact.name)
    ? `"${contact.name.replace(/(["\\])/g, String.raw`\$1`)}"`
    : contact.name;
  const recipient = name.length > 0 ? `${name} <${contact.email}>` : contact.email;
  const completed = `${dropStartOfName(before, typed, contact.name)}${recipient}, `;
  return { value: completed + after, cursor: completed.length };
}

/**
 * Puts pasted lines or cells into a recipient field with commas between them, since a one-line
 * field would join them with spaces. Text on one line is left to the browser.
 */
export function pasteRecipients(
  input: Pick<HTMLInputElement, "value" | "selectionStart" | "selectionEnd">,
  text: string,
): RecipientEdit | undefined {
  if (!/[\r\n\t]/.test(text)) return undefined;
  const entries = text.split(/[\r\n\t]+/).map((entry) => entry.replace(/[,;\s]+$/, "").trim());
  const joined = entries.filter((entry) => entry.length > 0).join(", ");
  const before = `${input.value.slice(0, input.selectionStart ?? undefined)}${joined}`;
  const after = input.value.slice(input.selectionEnd ?? input.value.length);
  return { value: before + after, cursor: before.length };
}
