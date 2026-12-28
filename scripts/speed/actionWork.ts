import type { StoreDb } from "../../apps/daemon/src/store/StoreDb.ts";
import type { SpeedMeasurements } from "./speedLimits.ts";
import { WindowQuestions } from "./windowQuestions.ts";

function findId(store: StoreDb, sql: string): string {
  return String(store.db.prepare(sql).get()?.["id"]);
}

/** Counts what putting mail away, bringing it back and sending take. Nothing leaves the outbox. */
export async function measureActions(store: StoreDb, dataDir: string): Promise<SpeedMeasurements> {
  const window = new WindowQuestions(store, dataDir);
  const mail = findId(
    store,
    `SELECT max(id) AS id FROM inbox_items WHERE kind = 'mail' AND state = 'open'`,
  );
  const chat = findId(store, `SELECT min(container_id) AS id FROM items WHERE kind = 'chat'`);
  const held = await window.askAside("workspace.snapshot", { heldTags: {} });
  await window.change("settling a mail", "inbox.settle", { id: mail });
  await window.ask("showing that in the lists", "workspace.snapshot", {
    heldTags: (held as { readonly tags: object }).tags,
    canTakeRows: true,
  });
  await window.change("undoing that", "inbox.undo", { id: mail });
  await window.change("sending a chat message", "chat.stageMessage", {
    sendId: "made-up-message",
    channelId: chat,
    body: "See you there",
  });
  await window.change("answering a mail", "mail.stageReply", {
    sendId: "made-up-reply",
    inboxId: mail,
    body: "See you there",
    cc: "",
    bcc: "",
  });
  return window.measured;
}
