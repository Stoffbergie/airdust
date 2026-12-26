import type { OpenOrCreateChatResult } from "@airdust/contracts";

import type { DaemonRpcContext } from "../server/DaemonRpcHandlers.ts";
import { FROM_APP_FLAG } from "../store/chatAuthorId.ts";
import { readDirectMessageIds } from "../store/ChatMembersQuery.ts";
import { saveChatMembers } from "../store/chatPeople.ts";
import { toPersonKey } from "../store/personPictures.ts";
import { sqlAll, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { updateChatContainerMeta } from "./chatContainerMeta.ts";
import {
  buildChatContainerId,
  showListedChatContainer,
  upsertChatContainer,
} from "./chatContainerStore.ts";
import { areChatRequestsPaused } from "./chatReach.ts";
import { findChatDriver } from "./chatSyncCoordinator.ts";

const PERSON_KEY_BY_SOURCE: Record<"teams" | "slack", RegExp> = {
  teams: /^8:/,
  slack: /^[uw][a-z0-9]+$/,
};

const inFlightCreates = new Map<string, Promise<OpenOrCreateChatResult>>();

interface OpenOrCreateChatInput {
  readonly channelId?: string | undefined;
  readonly accountId?: string | undefined;
  readonly personIds: ReadonlyArray<string>;
}

interface EnabledChatAccount {
  readonly id: string;
  readonly source: "teams" | "slack";
  readonly label: string;
  readonly display_name: string;
}

function readChatAccount(store: StoreDb, accountId: string): EnabledChatAccount {
  const row = sqlGet<EnabledChatAccount>(
    store.db,
    `SELECT id, source, label, display_name FROM accounts
     WHERE id = ? AND enabled = 1 AND source IN ('teams', 'slack')`,
    accountId,
  );
  if (row === undefined) throw new Error("Choose a connected Teams or Slack workspace.");
  return row;
}

function openExistingChannel(store: StoreDb, channelId: string): OpenOrCreateChatResult {
  const row = sqlGet<{ readonly id: string }>(
    store.db,
    `SELECT c.id FROM containers c
     JOIN accounts a ON a.id = c.account_id AND a.enabled = 1
     WHERE c.id = ? AND c.is_included = 1 AND c.source IN ('teams', 'slack')`,
    channelId,
  );
  if (row === undefined) throw new Error("That conversation is no longer available.");
  return { channelId: row.id, created: false };
}

function findExistingGroupDm(
  store: StoreDb,
  accountId: string,
  targetKeys: ReadonlyArray<string>,
): string | undefined {
  const wanted = new Set(targetKeys);
  const groups = sqlAll<{ readonly id: string }>(
    store.db,
    `SELECT c.id FROM containers c
     JOIN identity_endpoints e ON e.dm_id = c.id AND e.account_id = c.account_id
     WHERE c.account_id = ? AND c.kind = 'dm' AND c.is_included = 1
       AND json_extract(c.meta_json, '$.hasAllMembers') = 1
       AND e.value_norm = c.external_id AND c.external_id NOT LIKE '%@unq.gbl.spaces'`,
    accountId,
  );
  for (const { id } of groups) {
    const members = sqlAll<{ readonly person_key: string }>(
      store.db,
      `SELECT m.person_key FROM chat_members m
       LEFT JOIN chat_people p ON p.account_id = ? AND p.person_key = m.person_key
       WHERE m.container_id = ? AND IFNULL(p.is_self, 0) = 0 AND IFNULL(p.is_bot, 0) = 0`,
      accountId,
      id,
    ).map((row) => row.person_key);
    if (members.length === wanted.size && members.every((key) => wanted.has(key))) return id;
  }
  return undefined;
}

function readSelfKey(store: StoreDb, accountId: string): string | undefined {
  return sqlGet<{ readonly person_key: string }>(
    store.db,
    `SELECT person_key FROM chat_people WHERE account_id = ? AND is_self = 1 LIMIT 1`,
    accountId,
  )?.person_key;
}

function describePeople(
  store: StoreDb,
  accountId: string,
  personKeys: ReadonlyArray<string>,
): string {
  const names = personKeys.map((key) => {
    const known = sqlGet<{ readonly name: string }>(
      store.db,
      `SELECT name FROM chat_people WHERE account_id = ? AND person_key = ? LIMIT 1`,
      accountId,
      key,
    )?.name;
    if (known !== undefined && known.length > 0) return known;
    const endpoint = sqlGet<{ readonly display_name: string }>(
      store.db,
      `SELECT display_name FROM identity_endpoints
       WHERE account_id = ? AND lower(value_norm) = ? LIMIT 1`,
      accountId,
      key,
    )?.display_name;
    if (endpoint !== undefined && endpoint.length > 0) return endpoint;
    const sender = sqlGet<{ readonly sender_name: string }>(
      store.db,
      `SELECT sender_name FROM items
       WHERE account_id = ? AND (lower(sender_email) = ? OR lower(sender_name) = ?)
       ORDER BY created_at DESC LIMIT 1`,
      accountId,
      key,
      key,
    )?.sender_name;
    return sender || key;
  });
  return names.join(", ");
}

function isKnownAccountPerson(store: StoreDb, accountId: string, key: string): boolean {
  const inPeople = sqlGet(
    store.db,
    `SELECT 1 FROM chat_people
     WHERE account_id = ? AND person_key = ? AND is_self = 0 AND is_bot = 0 LIMIT 1`,
    accountId,
    key,
  );
  if (inPeople !== undefined) return true;
  const inEndpoint = sqlGet(
    store.db,
    `SELECT 1 FROM identity_endpoints e
     JOIN containers c ON c.id = e.dm_id AND c.is_included = 1
     WHERE e.account_id = ? AND lower(e.value_norm) = ? AND e.is_self = 0
       AND c.kind = 'dm' AND (e.value_norm != c.external_id OR c.external_id LIKE '%@unq.gbl.spaces')
     LIMIT 1`,
    accountId,
    key,
  );
  if (inEndpoint !== undefined) return true;
  const senders = sqlAll<{ readonly sender_subject_id: string }>(
    store.db,
    `SELECT DISTINCT sender_subject_id FROM items
     WHERE account_id = ? AND (flags_mask & 8) = 0 AND (flags_mask & ${String(FROM_APP_FLAG)}) = 0
       AND sender_subject_id != ''`,
    accountId,
  );
  return senders.some((row) => toPersonKey(row.sender_subject_id) === key);
}

function validatePersonKeys(
  ctx: DaemonRpcContext,
  account: EnabledChatAccount,
  personKeys: ReadonlyArray<string>,
): void {
  const selfKey = readSelfKey(ctx.store, account.id);
  const ownPart = account.id.toLowerCase().split(":").at(-1) ?? "";
  const accountSelf = account.source === "teams" ? `8:orgid:${ownPart}` : ownPart;
  const format = PERSON_KEY_BY_SOURCE[account.source];
  for (const key of personKeys) {
    if (key === selfKey || key === accountSelf) {
      throw new Error("Choose someone else to start a chat with.");
    }
    if (ctx.mode === "live" && !format.test(key)) {
      throw new Error("That person cannot be messaged in this workspace.");
    }
    if (!isKnownAccountPerson(ctx.store, account.id, key)) {
      throw new Error("That person is not in this workspace.");
    }
  }
}

function buildFixtureExternalId(personKeys: ReadonlyArray<string>): string {
  const slug = personKeys
    .toSorted()
    .map((key) => key.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, ""))
    .join("_");
  return personKeys.length === 1 ? `dm-${slug}` : `group-${slug}`;
}

async function resolveCreatedExternalId(
  ctx: DaemonRpcContext,
  account: EnabledChatAccount,
  personKeys: ReadonlyArray<string>,
  driver: ReturnType<typeof findChatDriver>,
): Promise<string> {
  if (ctx.mode !== "live") return buildFixtureExternalId(personKeys);
  if (!ctx.store.allowSend) throw new Error("Turn on sending first.");
  if (ctx.connectivity.isOffline() || areChatRequestsPaused()) {
    throw new Error("You are offline right now.");
  }
  if (driver?.openConversation === undefined) {
    throw new Error("Sign in to this workspace before starting a new chat.");
  }
  return (await driver.openConversation(personKeys)).externalId;
}

async function createChatContainer(
  ctx: DaemonRpcContext,
  account: EnabledChatAccount,
  personKeys: ReadonlyArray<string>,
): Promise<OpenOrCreateChatResult> {
  const driver = ctx.mode === "live" ? findChatDriver(ctx.store, account.id) : undefined;
  const externalId = await resolveCreatedExternalId(ctx, account, personKeys, driver);
  const containerId = buildChatContainerId(account.id, externalId);
  const existed =
    sqlGet(
      ctx.store.db,
      `SELECT 1 FROM containers WHERE id = ? AND is_included = 1`,
      containerId,
    ) !== undefined;
  const isGroup = personKeys.length > 1;
  const identityValue = isGroup ? externalId : (personKeys[0] ?? externalId);
  upsertChatContainer(ctx.store, {
    accountId: account.id,
    source: account.source,
    kind: "dm",
    externalId,
    workspaceName: account.label || account.display_name,
    name: describePeople(ctx.store, account.id, personKeys),
    topic: "",
    memberCount: personKeys.length + 1,
    identity: {
      subjectId: identityValue,
      kind: account.source === "slack" ? "slack_user" : "mri",
      value: identityValue,
    },
  });
  showListedChatContainer(ctx.store, containerId);
  const selfKey = driver?.selfId ?? readSelfKey(ctx.store, account.id);
  saveChatMembers(ctx.store.db, containerId, {
    personIds: selfKey === undefined ? personKeys : [selfKey, ...personKeys],
    isComplete: true,
  });
  updateChatContainerMeta(ctx.store, containerId, { hasAllMembers: true });
  ctx.store.bumpRevision();
  ctx.onMutate();
  return { channelId: containerId, created: !existed };
}

/** Finds an existing channel, 1:1 DM, or group chat, or opens a new one via the provider. */
export async function openOrCreateChat(
  ctx: DaemonRpcContext,
  input: OpenOrCreateChatInput,
): Promise<OpenOrCreateChatResult> {
  if (input.channelId !== undefined && input.channelId.length > 0) {
    return openExistingChannel(ctx.store, input.channelId);
  }
  const accountId = input.accountId ?? "";
  if (accountId.length === 0) throw new Error("Choose a workspace for this chat.");
  const account = readChatAccount(ctx.store, accountId);
  const personKeys = [...new Set(input.personIds.map(toPersonKey).filter(Boolean))];
  if (personKeys.length === 0) throw new Error("Choose at least one person.");
  validatePersonKeys(ctx, account, personKeys);
  if (personKeys.length === 1) {
    const existingDm = readDirectMessageIds(ctx.store.db, accountId).get(personKeys[0] ?? "");
    if (existingDm !== undefined) return { channelId: existingDm, created: false };
  } else {
    const existingGroup = findExistingGroupDm(ctx.store, accountId, personKeys);
    if (existingGroup !== undefined) return { channelId: existingGroup, created: false };
  }
  const flightKey = `${account.id}\0${personKeys.toSorted().join(",")}`;
  const running = inFlightCreates.get(flightKey);
  if (running !== undefined) return running;
  const pending = createChatContainer(ctx, account, personKeys).finally(() => {
    inFlightCreates.delete(flightKey);
  });
  inFlightCreates.set(flightKey, pending);
  return pending;
}
