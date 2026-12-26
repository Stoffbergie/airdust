/** Mailbox target addressed inside Apple Mail AppleScript commands. */
export interface ScriptMailbox {
  readonly accountId: string;
  readonly path: ReadonlyArray<string>;
  readonly isLocal: boolean;
}

const NAMED_ESCAPES: Readonly<Record<string, string>> = {
  "\\": "\\\\",
  '"': '\\"',
  "\n": "\\n",
  "\r": "\\r",
  "\t": "\\t",
};

function isControlCharacter(codePoint: number): boolean {
  return codePoint < 0x20 || codePoint === 0x7f;
}

/**
 * Escapes arbitrary UTF-8 text into a safe AppleScript string expression using `character id` for
 * control characters so untrusted subjects/addresses/paths can never break out of quotes.
 */
export function quoteText(value: string): string {
  const pieces: Array<string> = [];
  let literal = "";
  for (const character of value) {
    const named = NAMED_ESCAPES[character];
    if (named !== undefined) {
      literal += named;
      continue;
    }
    const codePoint = character.codePointAt(0) ?? 0;
    if (isControlCharacter(codePoint)) {
      pieces.push(`"${literal}"`, `(character id ${String(codePoint)})`);
      literal = "";
      continue;
    }
    literal += character;
  }
  pieces.push(`"${literal}"`);
  return pieces.filter((piece) => piece !== '""' || pieces.length === 1).join(" & ");
}

/** Joins nested Apple Mail mailbox path segments with `/`. */
export function mailboxPathText(path: ReadonlyArray<string>): string {
  return path.join("/");
}

/** Builds an Apple Mail account specifier by account UUID. */
export function accountSpecifier(accountId: string): string {
  return `(first account whose id is ${quoteText(accountId)})`;
}

/** Builds an Apple Mail mailbox specifier, within its account unless it is on this Mac. */
export function mailboxSpecifier(mailbox: ScriptMailbox): string {
  const name = `mailbox ${quoteText(mailboxPathText(mailbox.path))}`;
  if (mailbox.isLocal) return name;
  return `${name} of ${accountSpecifier(mailbox.accountId)}`;
}

function isScriptableMessageId(messageId: string): boolean {
  return /^\d{1,18}$/.test(messageId);
}

/** Builds `first message of <mailbox> whose id is <rowId>` after strict numeric validation. */
export function messageSpecifier(mailbox: ScriptMailbox, messageId: string): string {
  if (!isScriptableMessageId(messageId)) {
    throw new Error("A message id must be a numeric row id before it goes into AppleScript");
  }
  return `first message of ${mailboxSpecifier(mailbox)} whose id is ${messageId}`;
}

export function lines(...parts: ReadonlyArray<string | ReadonlyArray<string>>): string {
  return parts.flat().join("\n");
}

export function indent(depth: number, text: ReadonlyArray<string>): ReadonlyArray<string> {
  return text.map((line) => `${"\t".repeat(depth)}${line}`);
}
