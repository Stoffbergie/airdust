import type { ChatDeliveryView, ChatSourceId } from "@airdust/contracts";
import { writeItemLink } from "@airdust/shared/itemLink";

import { changeMacNotes } from "../adapters/macNotes.ts";
import { describeChatDelivery } from "../store/chatDelivery.ts";
import { loadKept, saveKept } from "../store/NotificationState.ts";
import { sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";

const FOLLOWED_ID = "notification_replies";
const ON_THEIR_WAY: ReadonlySet<ChatDeliveryView["state"]> = new Set(["sending", "waiting"]);

interface ReplyRow {
  readonly outbox_id: string;
  readonly outbox_state: string;
  readonly outbox_ref: string | null;
  readonly item_id: string;
  readonly body: string;
  readonly source: ChatSourceId;
  readonly channel_id: string;
  readonly parent_id: string | null;
  readonly place: string;
}

function findReply(store: StoreDb, outboxId: string): ReplyRow | undefined {
  return sqlGet<ReplyRow>(
    store.db,
    `SELECT o.id AS outbox_id, o.state AS outbox_state, o.provider_ref AS outbox_ref,
            o.op_id AS item_id, json_extract(o.payload_json, '$.body') AS body,
            c.source, c.id AS channel_id, json_extract(o.payload_json, '$.parentId') AS parent_id,
            IIF(c.kind = 'channel', '#' || c.name, c.name) AS place
     FROM outbox o JOIN containers c ON c.id = json_extract(o.payload_json, '$.channelId')
     WHERE o.id = ?`,
    outboxId,
  );
}

function describeProblem(row: ReplyRow, { state, reason }: ChatDeliveryView) {
  if (state === "uncertain") {
    const subtitle = "Airdust could not see whether it arrived.";
    return { title: `Maybe not sent to ${row.place}`, subtitle };
  }
  const subtitle = reason ?? "Sending is off. Your reply is kept in the chat.";
  return { title: `Not sent to ${row.place}`, subtitle };
}

function readNoteId(outboxId: string): string {
  return `reply:${outboxId}`;
}

function tellNotSent(row: ReplyRow, delivery: ChatDeliveryView): void {
  const link = writeItemLink({
    source: row.source,
    targetId: row.item_id,
    channelId: row.channel_id,
    threadParentId: row.parent_id ?? undefined,
  });
  const id = readNoteId(row.outbox_id);
  const note = { id, ...describeProblem(row, delivery), body: row.body, link };
  changeMacNotes({ post: [note], remove: [] });
}

/** Says so when a reply that was written on a notification does not go out. */
export class ReplyNotifier {
  private readonly store: StoreDb;
  private readonly isOn: () => boolean;
  /** Replies by outbox id until they are delivered or removed, and whether each was told not sent. */
  private followed: Readonly<Record<string, boolean>>;

  constructor(options: { readonly store: StoreDb; readonly isOn: () => boolean }) {
    this.store = options.store;
    this.isOn = options.isOn;
    this.followed = loadKept(options.store, FOLLOWED_ID, {});
  }

  follow(outboxId: string): void {
    this.keep({ ...this.followed, [outboxId]: false });
  }

  /** Looks at how far each reply has come. */
  noteChange(): void {
    const before = Object.entries(this.followed);
    const followed: Record<string, boolean> = {};
    for (const [outboxId, wasTold] of before) {
      const row = this.isOn() ? findReply(this.store, outboxId) : undefined;
      const delivery = row === undefined ? undefined : describeChatDelivery(row);
      const isStuck = delivery !== undefined && !ON_THEIR_WAY.has(delivery.state);
      if (delivery !== undefined) followed[outboxId] = isStuck;
      if (row !== undefined && isStuck && !wasTold) tellNotSent(row, delivery);
      if (wasTold && !isStuck) changeMacNotes({ post: [], remove: [readNoteId(outboxId)] });
    }
    if (before.some(([outboxId, wasTold]) => followed[outboxId] !== wasTold)) this.keep(followed);
  }

  private keep(followed: Readonly<Record<string, boolean>>): void {
    this.followed = followed;
    saveKept(this.store, FOLLOWED_ID, followed);
  }
}
