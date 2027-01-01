// @effect-diagnostics globalDate:off
import type { OpenOrCreateChatResult } from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/app/knownFailure";

import type { DaemonRpcContext } from "../../../server/DaemonRpcHandlers.ts";
import { sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import {
  buildChatContainerId,
  isChatContainerActive,
  showListedChatContainer,
  upsertChatContainer,
} from "../store/list/chatContainerStore.ts";
import {
  describePeople,
  type EnabledChatAccount,
  resolveAccountSelfKey,
} from "../store/list/chatOpenOrCreateStore.ts";
import { saveChatMembers } from "../store/people/storedChatPeople.ts";
import type { ChatDriver } from "../sync/chatDriver.ts";
import { updateChatContainerMeta } from "./chatContainerMeta.ts";
import { findReachableChatConversation, rememberChatListing } from "./chatOpenedConversations.ts";

/** Where a chat is saved, and who hears that something changed. */
type ChangeContext = Pick<DaemonRpcContext, "store" | "onMutate">;

const IDENTITY_KINDS = { teams: "mri", slack: "slack_user", whatsapp: "whatsapp_user" } as const;

function requireActiveContainer(store: StoreDb, accountId: string, containerId: string): void {
  if (!isChatContainerActive(store, accountId, containerId)) {
    throw new KnownFailure("This conversation is turned off in Settings.");
  }
}

function rememberOpenedContainer(args: {
  readonly driver: ChatDriver | undefined;
  readonly account: EnabledChatAccount;
  readonly externalId: string;
  readonly workspaceTeamId: string | undefined;
  readonly name: string;
  readonly topic: string;
  readonly memberCount: number;
  readonly identityValue: string;
}): void {
  const { driver, account, externalId, workspaceTeamId, name, topic, memberCount, identityValue } =
    args;
  if (driver === undefined) return;
  rememberChatListing(driver, [
    {
      container: {
        accountId: account.id,
        source: account.source,
        kind: "dm",
        externalId,
        workspaceName: account.label || account.display_name,
        name,
        topic,
        memberCount,
        identity: {
          subjectId: identityValue,
          kind: IDENTITY_KINDS[account.source],
          value: identityValue,
        },
      },
      workspaceTeamId,
      activityKey: undefined,
      latestMs: 0,
    },
  ]);
}

function restoreMissingDmEndpoint(args: {
  readonly store: StoreDb;
  readonly account: EnabledChatAccount;
  readonly containerId: string;
  readonly externalId: string;
  readonly identityValue: string;
  readonly stored: {
    readonly name: string;
    readonly topic: string;
    readonly member_count: number;
  };
}): void {
  const { store, account, containerId, externalId, identityValue, stored } = args;
  const hasEndpoint =
    sqlGet(
      store.db,
      `SELECT 1 FROM identity_endpoints WHERE account_id = ? AND dm_id = ? LIMIT 1`,
      account.id,
      containerId,
    ) !== undefined;
  if (hasEndpoint) return;
  upsertChatContainer(store, {
    accountId: account.id,
    source: account.source,
    kind: "dm",
    externalId,
    workspaceName: account.label || account.display_name,
    name: stored.name,
    topic: stored.topic,
    memberCount: stored.member_count,
    identity: {
      subjectId: identityValue,
      kind: IDENTITY_KINDS[account.source],
      value: identityValue,
    },
  });
}

function reopenStoredContainer(args: {
  readonly ctx: ChangeContext;
  readonly driver: ChatDriver | undefined;
  readonly account: EnabledChatAccount;
  readonly containerId: string;
  readonly externalId: string;
  readonly workspaceTeamId: string | undefined;
  readonly identityValue: string;
  readonly stored: {
    readonly name: string;
    readonly topic: string;
    readonly member_count: number;
  };
}): OpenOrCreateChatResult {
  const { ctx, driver, account, containerId, externalId, workspaceTeamId, identityValue, stored } =
    args;
  restoreMissingDmEndpoint({
    store: ctx.store,
    account,
    containerId,
    externalId,
    identityValue,
    stored,
  });
  showListedChatContainer(ctx.store, containerId);
  requireActiveContainer(ctx.store, account.id, containerId);
  if (workspaceTeamId !== undefined) {
    updateChatContainerMeta(ctx.store, containerId, { workspaceTeamId });
  }
  if (findReachableChatConversation(containerId) === undefined) {
    rememberOpenedContainer({
      driver,
      account,
      externalId,
      workspaceTeamId,
      name: stored.name,
      topic: stored.topic,
      memberCount: stored.member_count,
      identityValue,
    });
  }
  ctx.store.bumpRevision();
  ctx.onMutate();
  return { channelId: containerId, created: false };
}

function saveNewContainer(args: {
  readonly ctx: ChangeContext;
  readonly driver: ChatDriver | undefined;
  readonly account: EnabledChatAccount;
  readonly personKeys: ReadonlyArray<string>;
  readonly containerId: string;
  readonly externalId: string;
  readonly workspaceTeamId: string | undefined;
  readonly identityValue: string;
}): OpenOrCreateChatResult {
  const { ctx, driver, account, personKeys, containerId, externalId, workspaceTeamId } = args;
  const { identityValue } = args;
  const name = describePeople(ctx.store, account.id, personKeys);
  const memberCount = personKeys.length + 1;
  upsertChatContainer(ctx.store, {
    accountId: account.id,
    source: account.source,
    kind: "dm",
    externalId,
    workspaceName: account.label || account.display_name,
    name,
    topic: "",
    memberCount,
    identity: {
      subjectId: identityValue,
      kind: IDENTITY_KINDS[account.source],
      value: identityValue,
    },
  });
  showListedChatContainer(ctx.store, containerId);
  requireActiveContainer(ctx.store, account.id, containerId);
  const selfKey = resolveAccountSelfKey(ctx.store, account, driver?.selfId);
  saveChatMembers(ctx.store.db, containerId, {
    personIds: selfKey === undefined ? personKeys : [selfKey, ...personKeys],
    isComplete: true,
  });
  updateChatContainerMeta(ctx.store, containerId, {
    hasAllMembers: true,
    ...(driver === undefined && { membersReadAtMs: Date.now() }),
    ...(workspaceTeamId !== undefined && { workspaceTeamId }),
  });
  rememberOpenedContainer({
    driver,
    account,
    externalId,
    workspaceTeamId,
    name,
    topic: "",
    memberCount,
    identityValue,
  });
  ctx.store.bumpRevision();
  ctx.onMutate();
  return { channelId: containerId, created: true };
}

/** Saves a newly created chat container, or re-shows an existing one without overwriting it. */
export function persistOpenedChatContainer(args: {
  readonly ctx: ChangeContext;
  readonly driver: ChatDriver | undefined;
  readonly account: EnabledChatAccount;
  readonly personKeys: ReadonlyArray<string>;
  readonly externalId: string;
  readonly workspaceTeamId: string | undefined;
}): OpenOrCreateChatResult {
  const { ctx, driver, account, personKeys, externalId, workspaceTeamId } = args;
  const containerId = buildChatContainerId(account.id, externalId);
  const identityValue = personKeys.length > 1 ? externalId : (personKeys[0] ?? externalId);
  const stored = sqlGet<{
    readonly name: string;
    readonly topic: string;
    readonly member_count: number;
  }>(ctx.store.db, `SELECT name, topic, member_count FROM containers WHERE id = ?`, containerId);
  if (stored !== undefined) {
    return reopenStoredContainer({
      ctx,
      driver,
      account,
      containerId,
      externalId,
      workspaceTeamId,
      identityValue,
      stored,
    });
  }
  return saveNewContainer({
    ctx,
    driver,
    account,
    personKeys,
    containerId,
    externalId,
    workspaceTeamId,
    identityValue,
  });
}
