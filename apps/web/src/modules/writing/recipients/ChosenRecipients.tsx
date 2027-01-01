import { Chip } from "../../../ui/chip.tsx";
import { RecipientFace } from "./RecipientFace.tsx";
import type { Recipient } from "./recipients.ts";
import { emailOf } from "./recipients.ts";

/** Everyone the message goes to. Taking out the last one asks again who it is for. */
export function ChosenRecipients(props: {
  readonly people: ReadonlyArray<Recipient>;
  readonly onRemove: (person: Recipient) => void;
}) {
  return props.people.map((person) => {
    const { key, name, isWrong = false } = person;
    return (
      <Chip
        key={key}
        shape="person"
        picture={<RecipientFace recipient={person} />}
        title={isWrong ? "This is not an email address" : emailOf(person)}
        removeLabel={`Remove ${name}`}
        onRemove={() => props.onRemove(person)}
      >
        <span className={`truncate ${isWrong ? "text-danger" : ""}`}>{name}</span>
      </Chip>
    );
  });
}
