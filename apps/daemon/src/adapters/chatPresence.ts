import type { ChatSourceId } from "@airdust/contracts";

import { sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { detectSlackInstallFlavor } from "./slack/slackProfile.ts";
import { hasTeamsLocalProfile } from "./teams/tokenStore.ts";

function hasConnectedAccount(store: StoreDb, source: ChatSourceId): boolean {
  const row = sqlGet<{ readonly id: string }>(
    store.db,
    `SELECT id FROM accounts WHERE source = ? AND id NOT LIKE '%:detected' LIMIT 1`,
    source,
  );
  return row !== undefined;
}

/** Drops the "found on this Mac" row of a source once a real account took its place. */
export function removeDetectedChatAccount(store: StoreDb, source: ChatSourceId): void {
  store.db.prepare(`DELETE FROM accounts WHERE source = ? AND id LIKE '%:detected'`).run(source);
}

function syncTeamsPresence(store: StoreDb): void {
  if (hasConnectedAccount(store, "teams")) return removeDetectedChatAccount(store, "teams");
  if (!hasTeamsLocalProfile()) return;
  store.upsertAccount({
    id: "teams:local:detected",
    source: "teams",
    displayName: "Microsoft Teams (unlock to sync)",
    label: "Teams",
    address: "Local Teams 2 cache",
    isPersonal: false,
    freshness: "unavailable",
    enabled: true,
  });
}

function syncSlackPresence(store: StoreDb): void {
  if (hasConnectedAccount(store, "slack")) return removeDetectedChatAccount(store, "slack");
  const flavor = detectSlackInstallFlavor();
  if (flavor === undefined) return;
  store.upsertAccount({
    id: `slack:${flavor}:detected`,
    source: "slack",
    displayName: "Slack Desktop (unlock to sync)",
    label: "Slack",
    address: "Local Slack Desktop cache",
    isPersonal: false,
    freshness: "unavailable",
    enabled: true,
  });
}

/** Offers Teams 2 and Slack Desktop when they are installed and nothing is connected yet. */
export function syncChatPresence(store: StoreDb): void {
  syncTeamsPresence(store);
  syncSlackPresence(store);
}
