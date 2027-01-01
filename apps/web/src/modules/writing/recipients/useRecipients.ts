import { useState } from "react";

import type { NewChatPersonRef } from "../../../workspace/workspaceTypes.ts";
import type { SavedEmail } from "../drafts/savedDrafts.ts";
import { readDraftRecipients, toDraftRecipients } from "../newMessage/draftRecipients.ts";
import type { Everyone } from "./directory.ts";
import {
  emailOf,
  isSameRecipient,
  lastWayOf,
  listSharedWays,
  type Recipient,
  type Way,
} from "./recipients.ts";

interface Chosen {
  readonly people: ReadonlyArray<Recipient>;
  /** The way that was picked, or the one of the draft that was opened. */
  readonly wayKey: string | undefined;
}

function readChosen(
  draft: SavedEmail,
  startWith: NewChatPersonRef | undefined,
  everyone: Everyone,
): Chosen {
  if (startWith !== undefined) {
    const { accountId, personId } = startWith;
    const person = everyone.recipients.find(({ ways }) =>
      ways.some((way) => way.kind === "chat" && way.key === accountId && way.personId === personId),
    );
    return { people: person === undefined ? [] : [person], wayKey: accountId };
  }
  const addressed = `${draft.target}${draft.cc}${draft.bcc}${draft.subject}`.trim();
  const isMail = draft.chat === undefined && (addressed !== "" || draft.original !== undefined);
  return {
    people: readDraftRecipients(draft),
    wayKey: draft.chat?.account.key ?? (isMail ? "mail" : undefined),
  };
}

/** Finds somebody as they are known now. Several people can share an address. */
function findKnown({ recipients }: Everyone, person: Recipient): Recipient {
  return (
    recipients.find(({ key }) => key === person.key) ??
    recipients.find((known) => isSameRecipient(known, person)) ??
    person
  );
}

/** Leaves out those who are there already, and those who are listed twice. */
function listNew(
  people: ReadonlyArray<Recipient>,
  picked: ReadonlyArray<Recipient>,
): ReadonlyArray<Recipient> {
  return picked.filter(
    (person, index) =>
      ![...people, ...picked.slice(0, index)].some((other) => isSameRecipient(other, person)),
  );
}

/** How a mail goes that only has people in Cc or Bcc. */
const MAIL_TO_COPIES: ReadonlyArray<Way> = [{ kind: "mail", key: "mail", email: "", lastAtMs: 0 }];

/** Takes the way that was picked, else the one the people were last written with by. */
function pickWay(ways: ReadonlyArray<Way>, wayKey: string | undefined): Way | undefined {
  return ways.find(({ key }) => key === wayKey) ?? lastWayOf(ways);
}

/** Leaves out the chats, so that a list for a mail does not show them. */
function withMailOnly(person: Recipient): Recipient {
  return { ...person, ways: person.ways.filter(({ kind }) => kind === "mail") };
}

/**
 * Who a new message goes to and by which way. A mail that was asked for, such as one passed on,
 * only offers people with an address until it is changed to a chat.
 */
export function useRecipients(options: {
  readonly draft: SavedEmail;
  readonly startWith: NewChatPersonRef | undefined;
  readonly everyone: Everyone;
  readonly onChange: (patch: Pick<SavedEmail, "target" | "chat">) => void;
}) {
  const { draft, startWith, everyone } = options;
  const [picked, setPicked] = useState<Chosen>();
  const [opened] = useState(draft);
  const chosen = picked ?? readChosen(opened, startWith, everyone);
  const [startedAsMail] = useState(chosen.wayKey === "mail");
  const people = chosen.people.map((person) => findKnown(everyone, person));
  const onlyHasCopies = people.length === 0 && `${draft.cc}${draft.bcc}`.trim() !== "";
  const mustBeMail = onlyHasCopies || (startedAsMail && chosen.wayKey === "mail");
  const isPassedOn = draft.original !== undefined;
  const sharedWays = onlyHasCopies ? MAIL_TO_COPIES : listSharedWays(everyone.recipients, people);
  const ways = sharedWays.filter(({ kind }) => !isPassedOn || kind === "mail");
  const way = pickWay(ways, chosen.wayKey);

  const change = (nextPeople: ReadonlyArray<Recipient>, wayKey: string | undefined) => {
    const nextWay = pickWay(listSharedWays(everyone.recipients, nextPeople), wayKey);
    setPicked({ people: nextPeople, wayKey: nextWay?.key ?? wayKey });
    options.onChange(toDraftRecipients(nextPeople, nextWay));
  };
  const canAdd = (person: Recipient): boolean => {
    if (mustBeMail && emailOf(person) === undefined) return false;
    if (people.length === 0) return true;
    if (people.some((other) => isSameRecipient(other, person))) return false;
    return listSharedWays(everyone.recipients, [...people, person]).length > 0;
  };
  return {
    people,
    ways,
    way,
    takesAddresses: everyone.hasMail && people.every((person) => emailOf(person) !== undefined),
    /** Those who can still get this message, together with who gets it already. */
    listAddable: () =>
      everyone.recipients
        .filter(canAdd)
        .map((person) => (mustBeMail ? withMailOnly(person) : person)),
    add: (picked: ReadonlyArray<Recipient>) => {
      const added = listNew(people, picked);
      const isMail = mustBeMail || added.length > 1;
      const keptKey = people.length === 0 ? undefined : way?.key;
      change([...people, ...added], isMail ? "mail" : keptKey);
    },
    remove: (person: Recipient) =>
      change(
        people.filter((other) => other !== person),
        way?.key,
      ),
    /** Keeps who it was asked to be for from still being filled in. */
    askAgain: () => {
      if (picked === undefined && people.length === 0) setPicked(chosen);
    },
    chooseWay: (wayKey: string) => change(people, wayKey),
  };
}
