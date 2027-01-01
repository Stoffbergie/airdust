/** Why a queued message has not left yet: there is no connection. */
export const WAITING_FOR_NETWORK = "waiting_for_network";

/** Why a queued mail has not left yet: Mail, or macOS on its behalf, has not answered Airdust. */
export const WAITING_FOR_MAIL = "waiting_for_mail";

/** Why a reply that waited has not left yet: nobody could look whether the other person wrote. */
export const LOOKING_FOR_ANSWERS = "looking_for_answers";

/** Why a reply is held: the other person wrote again while it waited for a connection. */
export const ANSWERED_MEANWHILE = "answered_meanwhile";

/** Why a reply is held: its conversation cannot be read, so nobody knows whether they wrote. */
export const NOT_LOOKED_AT = "not_looked_at";

/** Why a reply was held here and not by the person. */
const HELD_BY_AIRDUST: ReadonlySet<string | null> = new Set([ANSWERED_MEANWHILE, NOT_LOOKED_AT]);

const WAIT_REASONS: ReadonlySet<string | null> = new Set([
  WAITING_FOR_NETWORK,
  WAITING_FOR_MAIL,
  LOOKING_FOR_ANSWERS,
]);

/** SQL for a message that goes out by itself at a moment nobody knows yet. */
export const WAITS_FOR_NETWORK_SQL = `(state = 'pending_undo'
  AND provider_ref IN ('${WAITING_FOR_NETWORK}', '${LOOKING_FOR_ANSWERS}'))`;

/**
 * SQL for what is kept of a message the person sends from the outbox. Sending a reply that is being
 * checked, or that was held by that check, also decides that it needs none. Trying again after
 * something else went wrong does not. It also remembers when the message was written, because its
 * place in the outbox starts over. What a connection sent by itself is the person's from then on.
 */
export const SENT_BY_PERSON_SQL = `json_set(json_remove(payload_json,
    '$.newestSeenAt', '$.heldAt', '$.heldByAnswer', '$.backOnlineDismissed',
    '$.sentByAgent', '$.tries', '$.limitedAt', '$.wasInOutbox'),
  '$.sendAnyway', CASE
    WHEN state = 'pending_undo' OR provider_ref IN ('${ANSWERED_MEANWHILE}', '${NOT_LOOKED_AT}') THEN 1
    ELSE json_extract(payload_json, '$.sendAnyway') END,
  '$.writtenAt', coalesce(json_extract(payload_json, '$.writtenAt'), created_at))`;

/** The same for one that may have gone out, which says so until that is known. */
export const SENT_AGAIN_SQL = `json_set(${SENT_BY_PERSON_SQL}, '$.mayHaveBeenSent', 1)`;

/**
 * Why a message is not on its way. One held by the person says nothing, they know, and what a
 * message once waited for says nothing after it was taken out of the queue.
 */
export function readUnsentReason(row: {
  readonly state: string;
  readonly provider_ref: string | null;
}): string | undefined {
  if (row.state === "confirmed" || row.state === "cancelled") return undefined;
  const isHeldByPerson = row.state === "staged_no_send" && !HELD_BY_AIRDUST.has(row.provider_ref);
  const isPast = row.state !== "pending_undo" && WAIT_REASONS.has(row.provider_ref);
  return !isHeldByPerson && !isPast ? (row.provider_ref ?? undefined) : undefined;
}

/** SQL for a queued reply that is looked at first, and that the person can send without that. */
export const IS_LOOKING_SQL = `(state = 'pending_undo' AND provider_ref = '${LOOKING_FOR_ANSWERS}')`;
