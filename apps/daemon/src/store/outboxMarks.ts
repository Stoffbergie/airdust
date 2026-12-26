/** SQL for a message that was discarded in the outbox and can be brought back. */
export const IS_DISCARDED_SQL = `(state = 'cancelled'
  AND json_extract(payload_json, '$.heldAs') IS NOT NULL)`;

/** SQL for a message whose text was changed in the outbox. It keeps the text it was sent with. */
export const IS_CHANGED_SQL = `(json_extract(payload_json, '$.firstText') IS NOT NULL)`;

/** What the app hears once when it sends a message again that was discarded in the outbox. */
export const DISCARDED_BEFORE =
  "This was discarded in the outbox, so it is not sent. Send it again if you want it to go out";

/** What the app hears when a stale send arrives after the message was already changed in the outbox. */
export const CHANGED_IN_OUTBOX =
  "This was changed in the outbox, so this earlier text was not sent";
