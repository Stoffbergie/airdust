import { toast } from "@ui-sdk/react/toast";

import type { MailReplyTargets } from "@airdust/contracts";
import { nameMailbox, showAddress } from "@airdust/shared/automaticMail";
import {
  isSameMailPeople,
  type MailAddress,
  readTypedRecipients,
} from "@airdust/shared/mailAddresses";
import { buildSenderVisual } from "@airdust/shared/senderVisual";

import type { MentionPerson } from "./mentions.ts";
import type { MailPeople, SavedReply } from "./savedDrafts.ts";
import type { ContactSuggestionView } from "./workspaceTypes.ts";

type ChosenReply = Pick<SavedReply, "replyMode" | "people" | "hasCustomSubject">;

/** Everyone a reply goes to the way it is set now, and what it is called. */
export function resolveReplyPeople(targets: MailReplyTargets, reply: ChosenReply): MailPeople {
  const { subject } = targets;
  const nobody = { to: "", cc: "", bcc: "", subject };
  if (reply.replyMode === "chosen") return reply.people ?? nobody;
  if (reply.replyMode === "single") return { ...nobody, to: targets.reply };
  return { to: targets.replyAllTo, cc: targets.replyAllCc, bcc: "", subject };
}

/** What to save once people were chosen, which is nothing when it is everyone or the sender again. */
export function toChosenReply(targets: MailReplyTargets, people: MailPeople): ChosenReply {
  const isMode = (replyMode: "all" | "single") =>
    isSameMailPeople(people, resolveReplyPeople(targets, { replyMode }));
  if (isMode("all")) return { replyMode: "all", people: undefined, hasCustomSubject: undefined };
  if (isMode("single")) {
    return { replyMode: "single", people: undefined, hasCustomSubject: undefined };
  }
  const hasCustomSubject = people.subject !== targets.subject ? true : undefined;
  return { replyMode: "chosen", people, hasCustomSubject };
}

export function listPeople(...lists: ReadonlyArray<string>): ReadonlyArray<MailAddress> {
  return lists.flatMap(readTypedRecipients).flatMap(({ person }) => person ?? []);
}

/** Explains why a reply with no valid recipients cannot be sent yet. */
export function warnMissingRecipient(people: MailPeople): void {
  const invalid = [people.to, people.cc, people.bcc]
    .flatMap(readTypedRecipients)
    .find(({ person }) => person === undefined);
  toast(
    invalid === undefined
      ? "Add at least one recipient"
      : `"${invalid.raw}" is not an email address`,
  );
}

function firstName({ name, address }: MailAddress): string {
  const givenName = /,\s*(\S+)/.exec(name)?.[1] ?? name.trim().split(/\s+/)[0];
  return givenName || showAddress(address);
}

/** Calls people by their first name, by their full name when two share it, or else by address. */
export function shortNames(people: ReadonlyArray<MailAddress>): ReadonlyArray<string> {
  const fullName = ({ name, address }: MailAddress) => nameMailbox(name, address);
  const isShared = (person: MailAddress, nameOf: (other: MailAddress) => string) =>
    people.filter((other) => nameOf(other) === nameOf(person)).length > 1;
  return people.map((person) => {
    if (!isShared(person, firstName)) return firstName(person);
    return isShared(person, fullName) ? showAddress(person.address) : fullName(person);
  });
}

/** The name and face of somebody who gets a mail, from the contacts when they are in there. */
export function describePerson(
  { name, address }: MailAddress,
  contacts: ReadonlyArray<ContactSuggestionView>,
): MentionPerson {
  const id = address.toLowerCase();
  const contact = contacts.find(({ email }) => email.toLowerCase() === id);
  const shownName = nameMailbox(name || (contact?.name ?? ""), address);
  const { initials, tint } = contact ?? buildSenderVisual(shownName);
  return { id, name: shownName, initials, tint, avatarUrl: contact?.avatarUrl };
}

/** Whom the text of a mail can name. Not who gets a Bcc, as that would tell the others. */
export function listMentionable(
  { to, cc }: Pick<MailPeople, "to" | "cc">,
  contacts: ReadonlyArray<ContactSuggestionView>,
  ownAddress: string | undefined,
): ReadonlyArray<MentionPerson> {
  const people = listPeople(to, cc).map((person) => describePerson(person, contacts));
  const byId = new Map(people.map((person) => [person.id, person]));
  byId.delete(ownAddress?.toLowerCase() ?? "");
  return [...byId.values()];
}
