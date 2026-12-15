import {
  ConversationNotFoundError,
  EventNotFoundError,
  TeamsAuthUnavailableError,
  TenantMismatchError,
  type Account,
  type CalendarEvent,
  type Conversation,
} from "@teamdust/contracts";
import * as Effect from "effect/Effect";

import type { CacheDbHandle } from "../store/CacheDb.ts";

/** Resolves and validates the target tenant for a mutating operation, failing closed when ambiguous. */
export function resolveWriteTenantFromAccounts(
  accounts: ReadonlyArray<Account>,
  requestedTenantId: string | undefined,
): Effect.Effect<string, TeamsAuthUnavailableError | TenantMismatchError> {
  if (accounts.length === 0) {
    return Effect.fail(
      new TeamsAuthUnavailableError({
        reason: "No signed-in Microsoft Teams 2 accounts were found.",
      }),
    );
  }
  const trimmed = requestedTenantId?.trim() ?? "";
  if (trimmed.length === 0) {
    if (accounts.length > 1) {
      return Effect.fail(
        new TenantMismatchError({
          reason:
            "Multiple Teams accounts are signed in. Provide tenantId explicitly for write operations.",
        }),
      );
    }
    return Effect.succeed(accounts[0]!.tenantId);
  }
  const matched = accounts.find((account) => account.tenantId === trimmed);
  if (matched === undefined) {
    return Effect.fail(
      new TenantMismatchError({
        expectedTenantId: trimmed,
        reason: `Tenant "${trimmed}" is not a signed-in Teams account.`,
      }),
    );
  }
  return Effect.succeed(matched.tenantId);
}

/** Verifies a conversation exists in the target tenant, failing with TenantMismatchError if owned by another tenant. */
export function requireConversationInTenant(
  db: CacheDbHandle,
  tenantId: string,
  conversationId: string,
): Effect.Effect<Conversation, ConversationNotFoundError | TenantMismatchError> {
  const existing = db.getConversation(tenantId, conversationId);
  if (existing !== null) {
    return Effect.succeed(existing);
  }
  const otherTenants = db.findConversationTenants(conversationId);
  if (otherTenants.length > 0) {
    const actualTenantId = otherTenants[0]!;
    return Effect.fail(
      new TenantMismatchError({
        expectedTenantId: tenantId,
        actualTenantId,
        reason: `Conversation ${conversationId} belongs to tenant ${actualTenantId}, not ${tenantId}.`,
      }),
    );
  }
  return Effect.fail(new ConversationNotFoundError({ conversationId }));
}

/** Ensures a conversation is not owned by a different cached tenant before mutating it. */
export function assertConversationNotInOtherTenant(
  db: CacheDbHandle,
  tenantId: string,
  conversationId: string,
  options?: { readonly requireCachedWhenTenantHasData?: boolean | undefined },
): Effect.Effect<Conversation | null, ConversationNotFoundError | TenantMismatchError> {
  const existing = db.getConversation(tenantId, conversationId);
  if (existing !== null) {
    return Effect.succeed(existing);
  }
  const otherTenants = db.findConversationTenants(conversationId);
  if (otherTenants.length > 0) {
    const actualTenantId = otherTenants[0]!;
    return Effect.fail(
      new TenantMismatchError({
        expectedTenantId: tenantId,
        actualTenantId,
        reason: `Conversation ${conversationId} belongs to tenant ${actualTenantId}, not ${tenantId}.`,
      }),
    );
  }
  if (options?.requireCachedWhenTenantHasData && db.hasTenantData(tenantId)) {
    return Effect.fail(new ConversationNotFoundError({ conversationId }));
  }
  return Effect.succeed(null);
}

/** Verifies a calendar event exists in the target tenant, failing with TenantMismatchError if owned by another tenant. */
export function requireCalendarEventInTenant(
  db: CacheDbHandle,
  tenantId: string,
  eventId: string,
): Effect.Effect<CalendarEvent, EventNotFoundError | TenantMismatchError> {
  const existing = db.getCalendarEvent(tenantId, eventId);
  if (existing !== null) {
    return Effect.succeed(existing);
  }
  const otherTenants = db.findCalendarEventTenants(eventId);
  if (otherTenants.length > 0) {
    const actualTenantId = otherTenants[0]!;
    return Effect.fail(
      new TenantMismatchError({
        expectedTenantId: tenantId,
        actualTenantId,
        reason: `Calendar event ${eventId} belongs to tenant ${actualTenantId}, not ${tenantId}.`,
      }),
    );
  }
  return Effect.fail(new EventNotFoundError({ eventId }));
}
