import * as Schema from "effect/Schema";

export class TeamsAuthUnavailableError extends Schema.TaggedError<TeamsAuthUnavailableError>()(
  "TeamsAuthUnavailableError",
  {
    reason: Schema.String,
  },
) {
  override get message(): string {
    return this.reason;
  }
}

export class TeamsApiError extends Schema.TaggedError<TeamsApiError>()("TeamsApiError", {
  operation: Schema.String,
  status: Schema.optional(Schema.Number),
  reason: Schema.String,
}) {
  override get message(): string {
    return this.status === undefined
      ? `${this.operation}: ${this.reason}`
      : `${this.operation} (${this.status}): ${this.reason}`;
  }
}

export class ConversationNotFoundError extends Schema.TaggedError<ConversationNotFoundError>()(
  "ConversationNotFoundError",
  {
    conversationId: Schema.String,
  },
) {
  override get message(): string {
    return `Conversation not found: ${this.conversationId}`;
  }
}

export class MessageNotFoundError extends Schema.TaggedError<MessageNotFoundError>()(
  "MessageNotFoundError",
  {
    conversationId: Schema.String,
    messageId: Schema.String,
  },
) {
  override get message(): string {
    return `Message not found: ${this.messageId}`;
  }
}

export class EventNotFoundError extends Schema.TaggedError<EventNotFoundError>()(
  "EventNotFoundError",
  {
    eventId: Schema.String,
  },
) {
  override get message(): string {
    return `Calendar event not found: ${this.eventId}`;
  }
}

export class ReadOnlyModeError extends Schema.TaggedError<ReadOnlyModeError>()(
  "ReadOnlyModeError",
  {
    operation: Schema.String,
  },
) {
  override get message(): string {
    return `Cannot run ${this.operation} while Teamdust is in read-only mode.`;
  }
}

export class InvalidInputError extends Schema.TaggedError<InvalidInputError>()(
  "InvalidInputError",
  {
    reason: Schema.String,
  },
) {
  override get message(): string {
    return this.reason;
  }
}

export class TenantMismatchError extends Schema.TaggedError<TenantMismatchError>()(
  "TenantMismatchError",
  {
    expectedTenantId: Schema.optional(Schema.String),
    actualTenantId: Schema.optional(Schema.String),
    reason: Schema.String,
  },
) {
  override get message(): string {
    return this.reason;
  }
}
