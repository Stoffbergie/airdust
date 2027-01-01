import { prepareMailSearch } from "../../apps/daemon/src/modules/mail/search/SearchMailQuery.ts";
import type { StoreDb } from "../../apps/daemon/src/store/StoreDb.ts";
import type { SpeedMeasurements } from "./speedLimits.ts";
import { WindowQuestions } from "./windowQuestions.ts";

/** Counts what it takes to answer the window, and how much it is sent. */
export async function measureAnswers(store: StoreDb, dataDir: string): Promise<SpeedMeasurements> {
  const window = new WindowQuestions(store, dataDir);
  const first = await window.ask("opening the window", "workspace.snapshot", {
    heldTags: {},
    canTakeRows: true,
  });
  const heldTags = (first as { readonly tags: object }).tags;
  await window.ask("looking again without news", "workspace.snapshot", {
    heldTags,
    canTakeRows: true,
  });
  const chat = store.db
    .prepare(
      `SELECT container_id AS id FROM items WHERE kind = 'chat' GROUP BY container_id ORDER BY count(*) DESC LIMIT 1`,
    )
    .get();
  await window.ask("opening a chat", "chat.getStream", { channelId: chat?.["id"] });
  await window.ask("asking who is in a chat", "chat.getDetails", { channelId: chat?.["id"] });
  const mail = store.db.prepare(`SELECT max(id) AS id FROM inbox_items WHERE kind = 'mail'`).get();
  await window.ask("opening a mail", "mail.getDetail", { inboxId: mail?.["id"] });
  prepareMailSearch(store.db);
  await window.ask("opening the search window", "search.answer", { query: "" });
  await window.ask("searching a common word", "search.answer", { query: "plan" });
  await window.ask("searching two words", "search.answer", { query: "update person7" });
  await window.ask("searching what is nowhere", "search.answer", { query: "zzqx" });
  return window.measured;
}
