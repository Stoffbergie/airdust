import { formatMailAddresses } from "@airdust/shared/mail/mailAddresses";

import type { AccountSummary, CalendarEventItem } from "../../../workspace/workspaceTypes.ts";
import { EMPTY_EMAIL_DRAFT } from "../../writing/drafts/composeHelpers.ts";
import { newDraftId, type SavedEmail } from "../../writing/drafts/savedDrafts.ts";
import { listGuests } from "../eventForm/eventGuests.ts";

/** Starts a mail to everyone else in the event, from the address that was invited. */
export function writeToGuests(
  event: CalendarEventItem,
  accounts: ReadonlyArray<AccountSummary>,
): SavedEmail {
  const own =
    event.attendees.find(({ role }) => role === "You")?.email ??
    accounts.find(({ id }) => id === event.accountId)?.address;
  const mailbox = accounts.find(
    ({ source, enabled, address }) =>
      source === "mail" && enabled && address.toLowerCase() === (own ?? "").toLowerCase(),
  );
  const ownAddresses = accounts.map(({ address }) => address);
  const people = listGuests(event, ownAddresses).filter(({ person }) => person.email.includes("@"));
  return {
    ...EMPTY_EMAIL_DRAFT,
    id: newDraftId("email"),
    fromAccountId: mailbox?.id,
    target: formatMailAddresses(
      people.map(({ person }) => ({ name: person.name, address: person.email })),
    ),
    subject: event.title,
  };
}
