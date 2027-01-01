import * as Schema from "effect/Schema";

import { sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { SWITCHED_OFF_CHATS_SQL } from "../accounts/store/SourceSwitches.ts";
import {
  CALENDAR_CHANGE_KIND,
  CreatePayload,
  NEW_EVENT_KINDS,
} from "../calendar/store/meetingPayload.ts";
import { type OutgoingMessage, verifyAgentDraftPolicy } from "./agentSendPolicy.ts";
import { readQueuedReaction } from "./chat/agentReaction.ts";
import type { ClaimedOutboxRow } from "./outboxPolicy.ts";
import { NEVER_CONNECTED } from "./waitingForNetwork.ts";

const isCreate = Schema.is(CreatePayload);

/**
 * Whether a conversation is off in Settings. One that WhatsApp does not show only looks that way: a
 * deleted one comes back with the message, and its sender says so when it is locked.
 */
const IS_SWITCHED_OFF_SQL = `is_included = 0
  AND (source <> 'whatsapp' OR id IN (${SWITCHED_OFF_CHATS_SQL}))`;

/** Whether the person turned a conversation off, or left it. */
export function isChatOff(store: StoreDb, accountId: string, channelId: string): boolean {
  const sql = `SELECT 1 FROM containers WHERE id = ? AND account_id = ? AND ${IS_SWITCHED_OFF_SQL}`;
  return sqlGet(store.db, sql, channelId, accountId) !== undefined;
}

function isAccountOn(store: StoreDb, accountId: string): boolean {
  const sql = `SELECT 1 FROM accounts WHERE id = ? AND enabled = 1`;
  return sqlGet(store.db, sql, accountId) !== undefined;
}

function canWriteIn(store: StoreDb, calendarId: string): boolean {
  const sql = `SELECT 1 FROM accounts
    WHERE id = ? AND enabled = 1 AND meta_json ->> '$.readOnly' IS NOT 1`;
  return sqlGet(store.db, sql, calendarId) !== undefined;
}

/** The calendar of an event, which can be another account than the one that invites people. */
function findEventCalendar({ kind, accountId, payload }: OutgoingMessage): string | undefined {
  if (kind === CALENDAR_CHANGE_KIND) return accountId;
  if (!NEW_EVENT_KINDS.includes(kind) || !isCreate(payload)) return undefined;
  return payload.meeting.calendarAccountId;
}

/** Says why a message may not go out: its account or channel is off, or its agent lost permission. */
export function findRefusal(store: StoreDb, message: OutgoingMessage): string | undefined {
  const calendarId = findEventCalendar(message);
  const isOn = isAccountOn(store, message.accountId);
  if (!isOn || (calendarId !== undefined && !canWriteIn(store, calendarId))) {
    return "error:account_disabled";
  }
  const { channelId: place } = readQueuedReaction(message.payload) ?? message.payload;
  const channelId = typeof place === "string" ? place : "";
  if (channelId !== "" && isChatOff(store, message.accountId, channelId)) {
    return "error:channel_disabled";
  }
  const wasDraft =
    message.kind === "agent_draft_approve" || typeof message.payload["draftId"] === "string";
  if (!wasDraft) return undefined;
  const policyCheck = verifyAgentDraftPolicy(store, message);
  return policyCheck.ok ? undefined : (policyCheck.reason ?? "error:send_policy_denied");
}

/** Says why a message that was claimed may not go out after all, or nothing when it may. */
export type SendCheck = () => string | undefined;

/**
 * Mail, sign-ins, and file uploads can take a while, so this is asked again right before a message
 * is handed over. One that is stopped by staying offline goes back to the queue.
 */
export function watchPermission(
  store: StoreDb,
  row: ClaimedOutboxRow,
  isOffline: () => boolean = () => false,
): SendCheck {
  const { sendingStops } = store;
  return () => {
    if (!store.allowSend || store.sendingStops !== sendingStops) return "error:sending_off";
    return findRefusal(store, row) ?? (isOffline() ? NEVER_CONNECTED : undefined);
  };
}
