import type { NewChatPersonOption } from "@airdust/contracts";

const WHATSAPP_NUMBER_RE = /^(\d+)@s\.whatsapp\.net$/;
const TYPED_NUMBER_RE = /^\+?[\d\s()-]{3,}$/;

/** The numbers WhatsApp knows someone by. */
export function listPhones({ targets }: NewChatPersonOption): ReadonlyArray<string> {
  return targets.flatMap(({ personId = "" }) => {
    const number = WHATSAPP_NUMBER_RE.exec(personId)?.[1];
    return number === undefined ? [] : [`+${number}`];
  });
}

/** Finds a number however it was typed, also without the code of its country. */
export function hasPhone(person: NewChatPersonOption, query: string): boolean {
  if (!TYPED_NUMBER_RE.test(query)) return false;
  const digits = query.replaceAll(/\D/g, "").replace(/^0+/, "");
  return digits !== "" && listPhones(person).some((phone) => phone.includes(digits));
}
