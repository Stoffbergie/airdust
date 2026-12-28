const PERSON_RE = /@(?:s\.whatsapp\.net|lid)$/;
const PHONE_RE = /^(\d+)@s\.whatsapp\.net$/;

/** The id of a person or group, without the device a message was written on. */
export function toWhatsAppId(jid: string): string {
  const [user = "", server = ""] = jid.trim().toLowerCase().split("@");
  if (user.length === 0 || server.length === 0) return "";
  return `${user.replace(/[:.].*$/, "")}@${server}`;
}

/** Whether an id is that of a person, by their number or by the id that hides it. */
export function isWhatsAppPerson(id: string): boolean {
  return PERSON_RE.test(id);
}

/** Reads the digits of someone's number, or nothing when WhatsApp hides it. */
export function readPhoneDigits(id: string): string | undefined {
  return PHONE_RE.exec(id)?.[1];
}

/** The number to show for someone, or nothing when WhatsApp hides it. */
export function describePhone(id: string): string | undefined {
  const digits = readPhoneDigits(id);
  return digits === undefined ? undefined : `+${digits}`;
}
