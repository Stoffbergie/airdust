/**
 * SQL for the state a queued row goes back to when it is not sent. A mail that may have been sent
 * before keeps saying so until its copy is found in Sent.
 */
export function heldStateSql(state: "cancelled" | "failed" | "staged_no_send"): string {
  return `CASE WHEN json_extract(payload_json, '$.mayHaveBeenSent') = 1 THEN 'uncertain' ELSE '${state}' END`;
}
