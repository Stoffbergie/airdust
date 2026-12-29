import { forgetMacContacts, readMacContactNames } from "./macContacts.ts";
import type { WhatsAppSession } from "./whatsappFolder.ts";
import { readWhatsAppBusinessNames } from "./whatsappPeople.ts";

/** Names that Airdust shows and that WhatsApp's own window may not, by the id of the person. */
export interface AddedNames {
  readonly macContacts: ReadonlyMap<string, string>;
  /** What businesses are called, for those that would show as a number. */
  readonly businesses: ReadonlyMap<string, string>;
}

let known: AddedNames | undefined;

/** Forgets the names, once nobody uses WhatsApp in Airdust anymore. */
export function forgetAddedNames(): void {
  known = undefined;
  forgetMacContacts();
}

/** Reads the names that are added to those in the chats. The same ones while they are unchanged. */
export function readAddedNames(session: Pick<WhatsAppSession, "phone">): AddedNames {
  const macContacts = readMacContactNames(session);
  const businesses = readWhatsAppBusinessNames();
  if (known?.macContacts === macContacts && known.businesses === businesses) return known;
  known = { macContacts, businesses };
  return known;
}
