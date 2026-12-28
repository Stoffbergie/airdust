import type { NewChatPersonOption } from "@airdust/contracts";

import type { NewChatChoice } from "./newChatInput.ts";

const WHATSAPP_NUMBER_RE = /^(\d+)@s\.whatsapp\.net$/;
const TYPED_NUMBER_RE = /^\+?[\d\s().-]{3,}$/;
/** What stands before the rest of a number. Only 1 and 7 are codes of one digit. */
const COUNTRY_CODE_RE = /^(?:[17]|[2-689]\d{1,2})$/;
const LONG_NUMBER_DIGITS = 7;

/** The numbers WhatsApp knows someone by. */
export function listPhones({ targets }: NewChatPersonOption): ReadonlyArray<string> {
  return targets.flatMap(({ personId = "" }) => {
    const number = WHATSAPP_NUMBER_RE.exec(personId)?.[1];
    return number === undefined ? [] : [`+${number}`];
  });
}

/** The digits of a typed number, and how much of the number they are said to be. */
function readTypedNumber(query: string) {
  if (!TYPED_NUMBER_RE.test(query)) return undefined;
  const typed = query.replaceAll(/[^\d+]/g, "");
  const digits = typed.replace(/^[+0]+/, "");
  if (digits === "") return undefined;
  const hasCountry = /^(?:\+|00)/.test(typed);
  return { digits, hasCountry, isLocal: !hasCountry && typed.startsWith("0") };
}

/**
 * Finds a number however it was typed, also without the code of its country. A long one has to fit
 * from its start, because digits in the middle belong to the number of somebody else.
 */
export function hasPhone(person: NewChatPersonOption, query: string): boolean {
  const typed = readTypedNumber(query);
  if (typed === undefined) return false;
  const { digits, hasCountry, isLocal } = typed;
  return listPhones(person).some((phone) => {
    const number = phone.slice(1);
    if (!isLocal && number.startsWith(digits)) return true;
    if (hasCountry) return false;
    if (digits.length < LONG_NUMBER_DIGITS) return number.includes(digits);
    return [1, 2, 3].some(
      (length) =>
        COUNTRY_CODE_RE.test(number.slice(0, length)) && number.startsWith(digits, length),
    );
  });
}

/** Whether a typed number is all of someone's number, with the code of its country. */
export function isWholePhone(person: NewChatPersonOption, query: string): boolean {
  const typed = readTypedNumber(query);
  return typed?.isLocal === false && listPhones(person).includes(`+${typed.digits}`);
}

/** Whether a text is the number of somebody who is not picked yet, and not just a short number. */
export function isNumberOfOne(
  text: string,
  choices: ReadonlyArray<NewChatChoice>,
  pickedKeys: ReadonlySet<string>,
): boolean {
  if ((readTypedNumber(text)?.digits.length ?? 0) < LONG_NUMBER_DIGITS) return false;
  return choices.some(
    (choice) =>
      choice.kind === "person" && !pickedKeys.has(choice.key) && hasPhone(choice.person, text),
  );
}
