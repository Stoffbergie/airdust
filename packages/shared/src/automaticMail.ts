/** What an address is called that nobody reads, such as `no-reply-abc@` or `drive-noreply@`. */
const UNREAD_NAME =
  /(?:^|[-_.+])(?:no|dont|do[-_.]?not)[-_.]?(?:reply|respond|response)(?![a-z])|^(?:mailer-daemon|postmaster|bounces?|automated)(?=$|[+=\d]|[-_.].*\d)/i;

/** A code that came with a reply address, as in `reply+AB12…@`. */
const REPLY_CODE = /^repl(?:y|ies)[+=](?=.*\d)[\w=-]{16,}$/i;
const HEX_CODE = /^(?=.*\d)[\da-f-]{24,}$/i;
const LONG_RUN = /[a-z\d]{16,}/gi;
const NO_WORD = /[bcdfghjklmnpqrstvwxz]{5}/i;

function readMailbox(address: string): string {
  return address.trim().slice(0, Math.max(0, address.trim().lastIndexOf("@")));
}

/** Whether digits keep turning up between letters, unlike in a name with a year or a number. */
function isCode(run: string): boolean {
  const numbers = run.match(/\d+/g)?.length ?? 0;
  return numbers > 2 || (numbers === 2 && NO_WORD.test(run));
}

/** Whether a machine made up what is before the @, so that it tells a reader nothing. */
export function isGeneratedAddress(address: string): boolean {
  const mailbox = readMailbox(address);
  if (REPLY_CODE.test(mailbox) || HEX_CODE.test(mailbox)) return true;
  return (mailbox.match(LONG_RUN) ?? []).some(isCode);
}

/** Whether a reply to this address is likely to be read by nobody. */
export function isUnreadAddress(address: string): boolean {
  return UNREAD_NAME.test(readMailbox(address)) || isGeneratedAddress(address);
}

/**
 * Whether the headers of a mail say that it was sent to many by a machine. Each alone is also on
 * mail of people: an out of office answer, an invitation, a mailing list.
 */
export function isSentByMachine(headers: ReadonlyMap<string, string>): boolean {
  const isGenerated = /^\s*auto-generated/i.test(headers.get("auto-submitted") ?? "");
  return isGenerated && /^\s*(?:bulk|junk)/i.test(headers.get("precedence") ?? "");
}

/** An address as text to read. In place of a made-up one it is the company's domain. */
export function showAddress(address: string): string {
  if (!isGeneratedAddress(address)) return address;
  const labels = address.slice(address.lastIndexOf("@") + 1).split(".");
  const isCountryPair = /^[^.]{2,3}\.[a-z]{2}$/i.test(labels.slice(-2).join("."));
  return labels.slice(isCountryPair ? -3 : -2).join(".");
}

/** What to call who a mail is from or to. */
export function nameMailbox(name: string, address: string): string {
  return name !== "" && !isGeneratedAddress(name) ? name : showAddress(address);
}

/** Leaves made-up addresses out of recipients that are written on one line. */
export function hideGeneratedAddresses(recipients: string): string {
  return recipients.replace(/ ?<([^<>]+)>|[^\s<>,;]+/g, (entry, bracketed?: string) => {
    if (bracketed === undefined) return showAddress(entry);
    return isGeneratedAddress(bracketed) ? "" : entry;
  });
}
