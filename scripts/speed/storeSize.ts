// @effect-diagnostics nodeBuiltinImport:off
import * as NodePath from "node:path";

import { storeChatMessages } from "../../apps/daemon/src/modules/chat/store/messages/chatMessageStore.ts";
import { StoreDb } from "../../apps/daemon/src/store/StoreDb.ts";
import { NOW_MS } from "./measurements.ts";
import type { SpeedMeasurements } from "./speedLimits.ts";

const MESSAGE_COUNT = 5000;
const MESSAGES_PER_PAGE = 100;
const MESSAGE_EVERY_MS = 300_000;
const PEOPLE = 40;
const REPLY_EVERY = 5;
const ACCOUNT_ID = "slack:T0MADEUP01:U0MADEUP01";
const CHANNEL_ID = "C0MADEUP01";
const TARGET = {
  source: "slack",
  accountId: ACCOUNT_ID,
  containerId: `${ACCOUNT_ID}:${CHANNEL_ID}`,
  containerExternalId: CHANNEL_ID,
  containerName: "project-plan",
  isSelf: () => false,
} as const;
const WORDS =
  "the plan for next week is ready so please look at it before we send a new version to them".split(
    " ",
  );

/** Writes a text of 5 to 44 words in which the words and numbers differ from message to message. */
function writeText(index: number): string {
  const words = Array.from({ length: 5 + ((index * 7) % 40) }, (_, place) =>
    place % 6 === 5
      ? `item${String((index * 31 + place) % 9000)}`
      : WORDS[(index * 13 + place * (1 + (index % 7))) % WORDS.length],
  );
  return words.join(" ");
}

function toTimestamp(ms: number): string {
  return `${String(ms / 1000)}.000100`;
}

function toMessage(index: number) {
  const person = index % PEOPLE;
  const sentAtMs = NOW_MS - (MESSAGE_COUNT - index) * MESSAGE_EVERY_MS;
  const text = writeText(index);
  const isReply = index % REPLY_EVERY === 1;
  return {
    externalId: toTimestamp(sentAtMs),
    parentExternalId: isReply ? toTimestamp(sentAtMs - MESSAGE_EVERY_MS) : undefined,
    senderSubjectId: `U0PERSON${String(person).padStart(2, "0")}`,
    senderName: `Person ${String(person)}`,
    senderInitials: "P",
    senderTint: "a",
    createdAtMs: sentAtMs,
    bodyText: text,
    blocks: [{ kind: "text", spans: [{ text }] }],
    isMention: false,
    replyCount: 0,
    reactions: [],
    files: [],
    links: [],
  } as const;
}

/** Measures how many bytes of the store one chat message takes, with its indexes. */
export function measureStoreSize(homeDir: string): SpeedMeasurements {
  const dbPath = NodePath.join(homeDir, "data/size.sqlite");
  const store = new StoreDb({ dbPath, allowSend: false });
  store.db.exec(`PRAGMA synchronous = OFF`);
  store.upsertAccount({
    id: ACCOUNT_ID,
    source: "slack",
    displayName: "Tidewell",
    label: "Tidewell",
    address: "dirk@tidewell.co",
    isPersonal: false,
    freshness: "live",
    enabled: true,
  });
  const readBytes = () =>
    Number(
      store.db
        .prepare(`SELECT page_count * page_size AS bytes FROM pragma_page_count, pragma_page_size`)
        .get()?.["bytes"],
    );
  const emptyBytes = readBytes();
  for (let first = 0; first < MESSAGE_COUNT; first += MESSAGES_PER_PAGE) {
    const page = Array.from({ length: MESSAGES_PER_PAGE }, (_, index) => toMessage(first + index));
    store.transaction(() => storeChatMessages(store, TARGET, page));
  }
  const bytes = readBytes();
  store.close();
  return {
    [`a store with ${String(MESSAGE_COUNT)} chat messages: bytes`]: { value: bytes },
    "one stored chat message: bytes": { value: Math.round((bytes - emptyBytes) / MESSAGE_COUNT) },
  };
}
