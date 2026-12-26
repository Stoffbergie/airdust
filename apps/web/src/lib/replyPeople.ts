import { toast } from "@ui-sdk/react/toast";

import type { MailReplyTargets } from "@airdust/contracts";
import {
  isSameMailPeople,
  type MailAddress,
  readTypedRecipients,
} from "@airdust/shared/mailAddresses";

import type { MailPeople, SavedReply } from "./savedDrafts.ts";

type ChosenReply = Pick<SavedReply, "replyMode" | "people">;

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
  if (isMode("all")) return { replyMode: "all", people: undefined };
  if (isMode("single")) return { replyMode: "single", people: undefined };
  return { replyMode: "chosen", people };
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
  return givenName || address;
}

/** Calls people by their first name, by their full name when two share it, or else by address. */
export function shortNames(people: ReadonlyArray<MailAddress>): ReadonlyArray<string> {
  const fullName = ({ name, address }: MailAddress) => name || address;
  const isShared = (person: MailAddress, nameOf: (other: MailAddress) => string) =>
    people.filter((other) => nameOf(other) === nameOf(person)).length > 1;
  return people.map((person) => {
    if (!isShared(person, firstName)) return firstName(person);
    return isShared(person, fullName) ? person.address : fullName(person);
  });
}
