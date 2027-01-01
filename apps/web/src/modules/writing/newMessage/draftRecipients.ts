import { formatMailAddresses, readTypedRecipients } from "@airdust/shared/mail/mailAddresses";
import { buildSenderVisual } from "@airdust/shared/people/senderVisual";

import type { SavedEmail } from "../drafts/savedDrafts.ts";
import {
  type ChatWay,
  emailOf,
  findChatWay,
  type Recipient,
  toMailRecipient,
  type Way,
} from "../recipients/recipients.ts";

/** Where an unfinished message goes when that is a chat. */
export interface DraftChat {
  readonly account: Pick<ChatWay, "key" | "source" | "workspaceName">;
  readonly people: ReadonlyArray<{
    readonly kind: Recipient["kind"];
    readonly name: string;
    readonly personId?: string | undefined;
    readonly chatId?: string | undefined;
  }>;
}

function toChatRecipients({ account, people }: DraftChat): ReadonlyArray<Recipient> {
  return people.map(({ kind, name, personId, chatId }) => ({
    key: `draft:${account.key}:${personId ?? chatId ?? name}`,
    kind,
    name,
    ...buildSenderVisual(name),
    ways: [{ kind: "chat", ...account, personId, chatId, lastAtMs: 0 }],
    memberIds: [],
  }));
}

/** Reads who an unfinished message goes to. */
export function readDraftRecipients(draft: SavedEmail): ReadonlyArray<Recipient> {
  if (draft.chat !== undefined) return toChatRecipients(draft.chat);
  return readTypedRecipients(draft.target).map(({ raw, person }) => {
    if (person !== undefined) return toMailRecipient({ name: person.name, email: person.address });
    return { ...toMailRecipient({ name: "", email: raw }), isWrong: true };
  });
}

/** What an unfinished message keeps of who it goes to, and by which way. */
export function toDraftRecipients(
  people: ReadonlyArray<Recipient>,
  way: Way | undefined,
): Pick<SavedEmail, "target" | "chat"> {
  if (way?.kind !== "chat") {
    const target = people
      .map((person) => {
        const address = emailOf(person) ?? "";
        const name = person.name === address ? "" : person.name;
        return person.isWrong === true ? address : formatMailAddresses([{ name, address }]);
      })
      .join(", ");
    return { target, chat: undefined };
  }
  const { key, source, workspaceName } = way;
  return {
    target: "",
    chat: {
      account: { key, source, workspaceName },
      people: people.map((person) => {
        const { personId, chatId } = findChatWay(person, key) ?? {};
        return { kind: person.kind, name: person.name, personId, chatId };
      }),
    },
  };
}

/** Whether there is more in an unfinished message than who it goes to. */
export function hasWrittenAnything(draft: SavedEmail): boolean {
  return (
    `${draft.subject}${draft.body}`.trim() !== "" ||
    draft.attachments.length > 0 ||
    draft.original !== undefined
  );
}
