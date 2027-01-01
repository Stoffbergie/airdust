import * as Schema from "effect/Schema";

import { asRecord } from "../../../formats/jsonValue.ts";
import { sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import {
  classifyChatSendError,
  classifyChatSendStatus,
  classifyUnsentError,
} from "../../chat/messages/chatSendFailure.ts";
import type { OutboxDeliveryOutcome, PacedOutboxRow } from "../../outbox/outboxPolicy.ts";
import type { SendCheck } from "../../outbox/sendPermission.ts";
import { requestTeams, type TeamsApiDeps, type TeamsAuthSession } from "../teamsApi.ts";
import { isTeamsApiError } from "../teamsHttp.ts";
import { isPartialCalendar } from "./teamsCalendar.ts";

export interface MeetingSend {
  readonly store: StoreDb;
  readonly outboxId: string;
  readonly accountId: string;
  readonly session: TeamsAuthSession;
  /** Says why this may not go out after all, when that changed while Teams was asked for more. */
  readonly findRefusal: SendCheck;
  readonly takeTurn: PacedOutboxRow["takeTurn"];
  readonly deps?: TeamsApiDeps | undefined;
}

interface TeamsWrite {
  readonly operation: string;
  readonly method: "POST" | "PUT" | "DELETE";
  readonly path: string;
  readonly body?: Record<string, unknown> | undefined;
}

/** Ends a delivery with its outcome. */
class DeliveryEnd extends Schema.TaggedError<DeliveryEnd>()("DeliveryEnd", {
  status: Schema.Literals(["failed", "uncertain"]),
  reason: Schema.String,
  retryAfterMs: Schema.optional(Schema.Number),
}) {}

export const isDeliveryEnd = Schema.is(DeliveryEnd);

export const refuse = (reason: string) =>
  new DeliveryEnd({ status: "failed", reason: `error:${reason}` });

/** Checked right before every write, because each can be turned off while Teams is asked for more. */
export function requireAllowed({
  store,
  accountId,
  findRefusal,
}: Pick<MeetingSend, "store" | "accountId" | "findRefusal">): void {
  if (!store.allowSend) throw refuse("sending_off");
  if (!store.safety.allowCalendarChanges) throw refuse("calendar_changes_off");
  const account = sqlGet(
    store.db,
    `SELECT 1 FROM accounts WHERE id = ? AND enabled = 1`,
    accountId,
  );
  if (account === undefined) throw refuse("account_disabled");
  const reason = findRefusal();
  if (reason !== undefined) throw new DeliveryEnd({ status: "failed", reason });
}

function toDeliveryEnd(outcome: OutboxDeliveryOutcome): DeliveryEnd {
  return new DeliveryEnd(
    outcome.status === "confirmed" ? { status: "uncertain", reason: "unknown" } : outcome,
  );
}

/** Describes an error that came while nothing was on its way. */
function toUnsent(err: unknown): DeliveryEnd {
  if (isDeliveryEnd(err)) return err;
  if (isPartialCalendar(err)) return refuse("not_found");
  return toDeliveryEnd(classifyUnsentError(err));
}

/** Runs a step that tells nobody anything, so when it goes wrong nothing was sent. */
export async function prepare<T>(step: Promise<T>): Promise<T> {
  try {
    return await step;
  } catch (err) {
    throw toUnsent(err);
  }
}

/** Writes a request. One that cannot be written never goes out. */
export function write<T>(describe: () => T): T {
  try {
    return describe();
  } catch {
    throw refuse("refused");
  }
}

/** Sends the one request that reaches other people. Without a clear answer it is never repeated. */
export async function deliver(
  send: MeetingSend,
  request: TeamsWrite,
): Promise<Record<string, unknown>> {
  const held = await send.takeTurn?.();
  if (held !== undefined) throw toDeliveryEnd(held);
  let isUnderWay = false;
  let response: Response;
  try {
    response = await requestTeams(
      send.session,
      {
        ...request,
        url: `${send.session.middleTier}/${request.path}`,
        signIn: "people",
        beforeAttempt: () => {
          requireAllowed(send);
          isUnderWay = true;
        },
        onTurnedDown: () => {
          isUnderWay = false;
        },
      },
      send.deps,
    );
  } catch (err) {
    if (!isUnderWay) throw toUnsent(err);
    const outcome = isTeamsApiError(err)
      ? classifyChatSendStatus(err.status, err.retryAfterMs)
      : classifyChatSendError(err);
    throw toDeliveryEnd(outcome);
  }
  return asRecord(await response.json().catch(() => ({})));
}

export function remember(
  send: MeetingSend,
  field: "call" | "isForSeries" | "made" | "target.objectId",
  value: unknown,
): void {
  send.store.db
    .prepare(`UPDATE outbox SET payload_json = json_set(payload_json, ?, json(?)) WHERE id = ?`)
    .run(`$.${field}`, JSON.stringify(value), send.outboxId);
}
