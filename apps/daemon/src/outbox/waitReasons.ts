/** Why a queued message has not left yet: there is no connection. */
export const WAITING_FOR_NETWORK = "waiting_for_network";

/** Why a reply that waited has not left yet: nobody could look whether the other person wrote. */
export const LOOKING_FOR_ANSWERS = "looking_for_answers";

/** Why a reply is held: the other person wrote again while it waited for a connection. */
export const ANSWERED_MEANWHILE = "answered_meanwhile";

/** Why a reply is held: its conversation cannot be read, so nobody knows whether they wrote. */
export const NOT_LOOKED_AT = "not_looked_at";

/** Why a reply was held here and not by the person. */
export const HELD_BY_AIRDUST: ReadonlySet<string | null> = new Set([
  ANSWERED_MEANWHILE,
  NOT_LOOKED_AT,
]);

/** SQL for a message that goes out by itself at a moment nobody knows yet. */
export const WAITS_FOR_NETWORK_SQL = `(state = 'pending_undo'
  AND provider_ref IN ('${WAITING_FOR_NETWORK}', '${LOOKING_FOR_ANSWERS}'))`;

/**
 * SQL for what is kept of a message the person sends from the outbox. Sending a reply that is being
 * checked, or that was held by that check, also decides that it needs none. Trying again after
 * something else went wrong does not.
 */
export const SENT_BY_PERSON_SQL = `json_set(json_remove(payload_json, '$.newestSeenAt'),
  '$.sendAnyway', CASE
    WHEN state = 'pending_undo' OR provider_ref IN ('${ANSWERED_MEANWHILE}', '${NOT_LOOKED_AT}') THEN 1
    ELSE json_extract(payload_json, '$.sendAnyway') END)`;

/** SQL for a queued reply that is looked at first, and that the person can send without that. */
export const IS_LOOKING_SQL = `(state = 'pending_undo' AND provider_ref = '${LOOKING_FOR_ANSWERS}')`;
