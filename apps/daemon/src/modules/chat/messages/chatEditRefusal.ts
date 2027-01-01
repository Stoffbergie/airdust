import { Schema } from "effect";

/** Says why a message cannot be edited here, before anything of it was changed. */
export class ChatEditRefusal extends Schema.TaggedError<ChatEditRefusal>()("ChatEditRefusal", {
  message: Schema.String,
}) {}

export const isChatEditRefusal = Schema.is(ChatEditRefusal);

/** Refuses to edit a message that would lose a part of what it says. */
export function refuseLossyEdit(app: "Teams" | "Slack" | "WhatsApp"): ChatEditRefusal {
  return new ChatEditRefusal({ message: `It can only be edited in ${app}.` });
}
