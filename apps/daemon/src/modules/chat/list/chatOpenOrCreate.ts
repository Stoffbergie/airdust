// @effect-diagnostics globalDate:off
import type { OpenOrCreateChatResult } from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/app/knownFailure";

import type { DaemonRpcContext } from "../../../server/DaemonRpcHandlers.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { toPersonKey } from "../../people/store/personPictures.ts";
import { classifyChatSendError, isChatUnsentError } from "../messages/chatSendFailure.ts";
import { isChatContainerActive } from "../store/list/chatContainerStore.ts";
import {
  type EnabledChatAccount,
  findExistingGroupDm,
  findWorkspaceTeamHint,
  type GroupDmRow,
  hasEnabledChatAccount,
  matchesExactMembers,
  openExistingChannel,
  readChatAccount,
  readGroupMemberKeys,
  resolveAccountSelfKey,
  selectGroupsToRefresh,
  validatePersonKeys,
} from "../store/list/chatOpenOrCreateStore.ts";
import { readDirectMessageIds } from "../store/people/ChatMembersQuery.ts";
import { saveChatMembers } from "../store/people/storedChatPeople.ts";
import {
  type ChatProblemKind,
  classifyChatProblem,
  isExplained,
  isSignInGone,
} from "../sync/chatProblem.ts";
import { areChatRequestsPaused, isChatAccountPaused, noteChatProblem } from "../sync/chatReach.ts";
import { findChatDriver } from "../sync/chatSyncCoordinator.ts";
import { readChatContainerMeta, updateChatContainerMeta } from "./chatContainerMeta.ts";
import { persistOpenedChatContainer } from "./chatOpenOrCreatePersist.ts";

const MAX_GROUP_REFRESH = 6;
const MAY_BE_OPENED =
  "The chat may have been opened, but the answer got lost. Look for it in the app before you try again.";
const WHY_NOT_OPENED: Record<ChatProblemKind, string> = {
  denied: "The chat was not opened. Airdust is not allowed to read this account.",
  signed_out: "The chat was not opened. The sign-in has expired. Sign in again in Settings.",
  rate_limited: "The chat was not opened. Try again in a few minutes.",
  unreachable: "The chat was not opened. There is no connection. Try again in a moment.",
  refused: "The chat was not opened. This account may not write to them.",
};
const inFlightCreates = new Map<string, Promise<OpenOrCreateChatResult>>();

interface OpenOrCreateChatInput {
  readonly channelId?: string | undefined;
  readonly accountId?: string | undefined;
  readonly personIds: ReadonlyArray<string>;
}

function isTeamsRefreshBlocked(ctx: DaemonRpcContext, accountId: string): boolean {
  return (
    ctx.connectivity.isOffline() ||
    areChatRequestsPaused() ||
    isChatAccountPaused(accountId) ||
    !hasEnabledChatAccount(ctx.store, accountId)
  );
}

async function refreshOneTeamsGroup(args: {
  readonly store: StoreDb;
  readonly accountId: string;
  readonly group: GroupDmRow;
  readonly wanted: ReadonlySet<string>;
  readonly driver: NonNullable<ReturnType<typeof findChatDriver>>;
  readonly selfKey: string | undefined;
}): Promise<{ readonly changed: boolean; readonly matched: boolean }> {
  const { store, accountId, group, wanted, driver, selfKey } = args;
  const ref = {
    externalId: group.external_id,
    workspaceTeamId: group.workspace_team_id ?? undefined,
  };
  const startedAt = Date.now();
  const roster = await driver.fetchMemberIds(ref);
  if (!roster.isComplete || !isChatContainerActive(store, accountId, group.id)) {
    return { changed: false, matched: false };
  }
  const meta = readChatContainerMeta(store, group.id);
  const currentReadAt = meta.membersReadAtMs ?? 0;
  const isStale = currentReadAt >= startedAt && meta.hasAllMembers === true;
  const changed = isStale
    ? false
    : saveChatMembers(store.db, group.id, roster) || group.has_all !== 1;
  if (!isStale) {
    updateChatContainerMeta(store, group.id, {
      hasAllMembers: true,
      membersReadAtMs: Date.now(),
      isGroupSizeKnown: undefined,
    });
  }
  const matched = matchesExactMembers(
    readGroupMemberKeys(store, accountId, group.id, selfKey),
    wanted,
  );
  return { changed, matched };
}

async function refreshTeamsGroupDms(args: {
  readonly ctx: DaemonRpcContext;
  readonly account: EnabledChatAccount;
  readonly targetKeys: ReadonlyArray<string>;
  readonly driver: ReturnType<typeof findChatDriver>;
  readonly selfKey: string | undefined;
}): Promise<string | undefined> {
  const { ctx, account, targetKeys, driver, selfKey } = args;
  if (driver === undefined || isTeamsRefreshBlocked(ctx, account.id)) return undefined;
  const wanted = new Set(targetKeys);
  const candidates = selectGroupsToRefresh({
    store: ctx.store,
    accountId: account.id,
    wanted,
    selfKey,
    maxExtra: MAX_GROUP_REFRESH,
  });
  let didChangeRoster = false;
  let matchedId: string | undefined;
  for (const group of candidates) {
    if (isTeamsRefreshBlocked(ctx, account.id)) break;
    try {
      const result = await refreshOneTeamsGroup({
        store: ctx.store,
        accountId: account.id,
        group,
        wanted,
        driver,
        selfKey,
      });
      if (result.changed) didChangeRoster = true;
      if (result.matched) {
        matchedId = group.id;
        break;
      }
    } catch (err) {
      noteChatProblem(account.id, err);
    }
  }
  if (didChangeRoster) {
    ctx.store.bumpRevision();
    ctx.onMutate();
  }
  return matchedId;
}

function buildFixtureExternalId(personKeys: ReadonlyArray<string>): string {
  const slug = personKeys
    .toSorted()
    .map((key) => key.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, ""))
    .join("_");
  return personKeys.length === 1 ? `dm-${slug}` : `group-${slug}`;
}

async function resolveCreatedConversation(
  ctx: DaemonRpcContext,
  account: EnabledChatAccount,
  personKeys: ReadonlyArray<string>,
  driver: ReturnType<typeof findChatDriver>,
): Promise<{ readonly externalId: string; readonly workspaceTeamId?: string | undefined }> {
  if (ctx.mode !== "live") return { externalId: buildFixtureExternalId(personKeys) };
  const beforeAttempt = () => {
    if (account.source === "whatsapp") return;
    if (!ctx.store.allowSend) throw new KnownFailure("Turn on sending first.");
    if (ctx.connectivity.isOffline() || areChatRequestsPaused()) {
      throw new KnownFailure("You are offline right now.");
    }
    readChatAccount(ctx.store, account.id);
  };
  beforeAttempt();
  if (driver?.openConversation === undefined) {
    throw new KnownFailure("Sign in to this workspace before starting a new chat.");
  }
  const teamHint =
    account.source === "slack"
      ? findWorkspaceTeamHint(ctx.store, account.id, personKeys)
      : undefined;
  return driver.openConversation(personKeys, teamHint, beforeAttempt).catch((err: unknown) => {
    if (err instanceof KnownFailure || !isExplained(err)) throw err;
    const problem = classifyChatProblem(err);
    const isInDoubt = !isChatUnsentError(err) && classifyChatSendError(err).status === "uncertain";
    if (problem === "unreachable" && isInDoubt) {
      throw new KnownFailure(MAY_BE_OPENED, { cause: err });
    }
    const isOnlyRefused = problem === "signed_out" && !isSignInGone(err);
    throw new KnownFailure(WHY_NOT_OPENED[isOnlyRefused ? "refused" : problem], { cause: err });
  });
}

async function createChatContainer(
  ctx: DaemonRpcContext,
  account: EnabledChatAccount,
  personKeys: ReadonlyArray<string>,
): Promise<OpenOrCreateChatResult> {
  const driver = ctx.mode === "live" ? findChatDriver(ctx.store, account.id) : undefined;
  const opened = await resolveCreatedConversation(ctx, account, personKeys, driver);
  readChatAccount(ctx.store, account.id);
  return persistOpenedChatContainer({
    ctx,
    driver,
    account,
    personKeys,
    externalId: opened.externalId,
    workspaceTeamId: opened.workspaceTeamId,
  });
}

async function findReusableGroupDm(
  ctx: DaemonRpcContext,
  account: EnabledChatAccount,
  personKeys: ReadonlyArray<string>,
): Promise<string | undefined> {
  if (account.source === "whatsapp") {
    throw new KnownFailure("Choose the group by its name, or make it in WhatsApp first.");
  }
  const driver = ctx.mode === "live" ? findChatDriver(ctx.store, account.id) : undefined;
  const selfKey = resolveAccountSelfKey(ctx.store, account, driver?.selfId);
  if (ctx.mode !== "live" || account.source === "slack") {
    return findExistingGroupDm(ctx.store, account.id, personKeys, selfKey);
  }
  if (ctx.connectivity.isOffline() || areChatRequestsPaused()) return undefined;
  return refreshTeamsGroupDms({
    ctx,
    account,
    targetKeys: personKeys,
    driver,
    selfKey,
  });
}

async function findOrCreateChat(
  ctx: DaemonRpcContext,
  account: EnabledChatAccount,
  personKeys: ReadonlyArray<string>,
): Promise<OpenOrCreateChatResult> {
  if (personKeys.length === 1) {
    const existingDm = readDirectMessageIds(ctx.store.db, account.id).get(personKeys[0] ?? "");
    if (existingDm !== undefined) return { channelId: existingDm, created: false };
  } else {
    const existingGroup = await findReusableGroupDm(ctx, account, personKeys);
    if (existingGroup !== undefined) return { channelId: existingGroup, created: false };
  }
  return createChatContainer(ctx, account, personKeys);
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
  if (accountId.length === 0) throw new KnownFailure("Choose a workspace for this chat.");
  const account = readChatAccount(ctx.store, accountId);
  const personKeys = [...new Set(input.personIds.map(toPersonKey).filter(Boolean))];
  if (personKeys.length === 0) throw new KnownFailure("Choose at least one person.");
  validatePersonKeys(ctx.store, ctx.mode, account, personKeys);
  const flightKey = `${account.id}\0${personKeys.toSorted().join(",")}`;
  const running = inFlightCreates.get(flightKey);
  if (running !== undefined) return running;
  const pending = findOrCreateChat(ctx, account, personKeys).finally(() => {
    inFlightCreates.delete(flightKey);
  });
  inFlightCreates.set(flightKey, pending);
  return pending;
}
