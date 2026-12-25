const RECIPIENT = String.raw`(?:"(?:\\.|[^"\\])*"|[^,;"])*`;
const COMPLETED_RECIPIENTS_RE = new RegExp(`^(?:${RECIPIENT}[,;])*\\s*`);
const LAST_RECIPIENT_RE = /[^,;\s][^,;]*[,;]\s*$/;
const RECIPIENT_RE = new RegExp(`^${RECIPIENT}`);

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

/** Writes a contact as one recipient, quoting a name that would read as a list. */
function writeRecipient(contact: { readonly name: string; readonly email: string }): string {
  const name = /[",;<>()@]/.test(contact.name)
    ? `"${contact.name.replace(/(["\\])/g, String.raw`\$1`)}"`
    : contact.name;
  return name.length > 0 ? `${name} <${contact.email}>` : contact.email;
}

/** Replaces the recipient the cursor is in with the chosen contact, keeping the others. */
export function completeRecipient(
  value: string,
  cursor: number,
  contact: { readonly name: string; readonly email: string },
): { readonly value: string; readonly cursor: number } {
  const { before, typed, after } = findRecipient(value, cursor);
  const completed = `${dropStartOfName(before, typed, contact.name)}${writeRecipient(contact)}, `;
  return { value: completed + after, cursor: completed.length };
}

/** The recipients in one pasted line: a name with its address in the next cell, or one per cell. */
function readPastedLine(line: string): Array<string> {
  const cells = line
    .split("\t")
    .map((cell) => cell.replace(/[,;\s]+$/, "").trim())
    .filter((cell) => cell.length > 0);
  const [name = "", address = ""] = cells;
  const email = /^<?([^\s@<>]+@[^\s@<>]+)>?$/.exec(address)?.[1];
  const isPerson = cells.length === 2 && email !== undefined && !name.includes("@");
  return isPerson ? [writeRecipient({ name, email })] : cells;
}

/**
 * The text to insert for pasted lines or cells, with commas between the people in them and those
 * already there, since a one-line field would join them. An address on the line after its name
 * stays with it. Text on one line is left to the browser.
 */
export function separatePastedRecipients(
  input: Pick<HTMLInputElement, "value" | "selectionStart" | "selectionEnd">,
  pasted: string,
): string | undefined {
  const text = pasted.trim();
  if (!/[\r\n\t]/.test(text)) return undefined;
  const lines = text.replace(/^([^@\s][^@\r\n]*)[\r\n]\s*(?=<)/gm, "$1 ").split(/[\r\n]+/);
  const before = input.value.slice(0, input.selectionStart ?? undefined).trimEnd();
  const after = input.value.slice(input.selectionEnd ?? input.value.length).trimStart();
  const start = /[^,;]$/.test(before) ? ", " : "";
  const end = /^[^,;]/.test(after) ? ", " : "";
  return `${start}${lines.flatMap(readPastedLine).join(", ")}${end}`;
}
