// @effect-diagnostics globalDate:off
import type { ConfiguredSourceId, SourceConfigMap } from "@airdust/contracts";

import type { StoreDb } from "../../../store/StoreDb.ts";
import { CHOSEN_CHATS_SQL, writeSourceConfigs } from "./SourceSwitches.ts";

/** What only the switches of Settings change, so a window with an older copy cannot undo it. */
const SWITCH_FIELDS = new Set(["choices", "isOff", "offAccountIds", "lastOnAccountId"]);

function isGroup(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Puts the changed fields into a section, and into a group such as its channels one by one. */
export function mergeSourceSection<T extends object>(section: T, patch: object): T {
  const changes = Object.entries(patch)
    .filter(([field]) => !SWITCH_FIELDS.has(field))
    .map(([field, value]) => {
      const stored = Object.entries(section).find(([name]) => name === field)?.[1] as unknown;
      return [field, isGroup(stored) && isGroup(value) ? { ...stored, ...value } : value];
    });
  return { ...section, ...Object.fromEntries(changes) };
}

function applyChannelToggles(
  store: StoreDb,
  entries: ReadonlyArray<readonly [string, boolean]>,
): void {
  const stmt = store.db.prepare(
    `UPDATE containers SET is_included = ? WHERE id = ? AND id NOT IN (${CHOSEN_CHATS_SQL})`,
  );
  for (const [id, enabled] of entries) {
    stmt.run(enabled ? 1 : 0, id);
  }
}

/** Drops what the mail sync noted by itself, not the user, to keep a conversation in the inbox. */
function forgetKeptOpenMail(store: StoreDb): void {
  store.db
    .prepare(
      `DELETE FROM local_triage_intent
       WHERE inbox_id LIKE 'mail:%' AND state = 'open' AND updated_at = seen_arrived_at
         AND unread_override IS NULL AND flagged_override IS NULL`,
    )
    .run();
}

function applyMailSideEffects(
  store: StoreDb,
  nextMail: SourceConfigMap["mail"],
  startModeChanged: boolean,
  applyLegacyAccountBuckets: boolean,
): void {
  if (applyLegacyAccountBuckets) {
    const workMarkedPersonal = nextMail.workLabel.trim().toLowerCase() === "personal";
    store.db
      .prepare(
        `UPDATE accounts SET enabled = ?, label = ?, is_personal = ? WHERE source = 'mail' AND is_personal = 0`,
      )
      .run(nextMail.workEnabled ? 1 : 0, nextMail.workLabel, workMarkedPersonal ? 1 : 0);
    store.db
      .prepare(
        `UPDATE accounts SET enabled = ?, label = ? WHERE source = 'mail' AND is_personal = 1`,
      )
      .run(nextMail.personalEnabled ? 1 : 0, nextMail.personalLabel);
  }
  if (startModeChanged && nextMail.startMode === "zero") {
    store.db
      .prepare(
        `INSERT INTO sync_cursors(account_id, container_id, cursor_value, updated_at)
         VALUES ('mail:config', 'start_cutoff', ?, ?)
         ON CONFLICT(account_id, container_id) DO UPDATE SET cursor_value = excluded.cursor_value, updated_at = excluded.updated_at`,
      )
      .run(String(Date.now()), Date.now());
    forgetKeptOpenMail(store);
  }
}

function applyCalendarSideEffects(
  store: StoreDb,
  patch: Record<string, unknown>,
  next: SourceConfigMap,
): void {
  const patchedCals = isGroup(patch["cals"]) ? patch["cals"] : {};
  const update = store.db.prepare(`UPDATE accounts SET enabled = ? WHERE id = ?`);
  if (typeof patchedCals["work"] === "boolean") {
    update.run(next.calendar.cals.work ? 1 : 0, "calendar:work");
  }
  if (typeof patchedCals["personal"] === "boolean") {
    update.run(next.calendar.cals.personal ? 1 : 0, "calendar:personal");
  }
  if (patchedCals["teams"] === false) {
    const enabledCount = store.db
      .prepare(`SELECT count(*) AS c FROM accounts WHERE source = 'calendar' AND enabled = 1`)
      .get() as { readonly c: number } | undefined;
    if ((enabledCount?.c ?? 0) === 0) {
      writeSourceConfigs(store, {
        ...next,
        calendar: { ...next.calendar, lastOnAccountId: "calendar:teams" },
      });
    }
  }
}

const TEAMS_SEED_MAP: ReadonlyArray<readonly [keyof SourceConfigMap["teams"]["channels"], string]> =
  [
    ["launch", "product-launch"],
    ["arch", "architecture"],
    ["crit", "design-crit"],
    ["ops", "release-ops"],
  ];

function applyTeamsSideEffects(
  store: StoreDb,
  patch: Record<string, unknown>,
  nextTeams: SourceConfigMap["teams"],
): void {
  const ch = isGroup(patch["channels"]) ? patch["channels"] : {};
  const pairs = TEAMS_SEED_MAP.filter(([key]) => typeof ch[key] === "boolean").map(
    ([key, id]) => [id, nextTeams.channels[key]] as const,
  );
  if (pairs.length > 0) applyChannelToggles(store, pairs);
}

function applySlackSideEffects(
  store: StoreDb,
  patch: Record<string, unknown>,
  nextSlack: SourceConfigMap["slack"],
  isFixture: boolean,
): void {
  const hasConnected = typeof patch["connected"] === "boolean";
  const ch = isGroup(patch["channels"]) ? patch["channels"] : {};
  if (isFixture && hasConnected) {
    store.db
      .prepare(`UPDATE accounts SET enabled = ? WHERE source = 'slack'`)
      .run(nextSlack.connected ? 1 : 0);
  }
  if (hasConnected || typeof ch["engineering"] === "boolean" || typeof ch["design"] === "boolean") {
    applyChannelToggles(store, [
      ["slack-engineering", nextSlack.connected && nextSlack.channels.engineering],
      ["slack-design", nextSlack.connected && nextSlack.channels.design],
    ]);
  }
}

/** Applies SQLite account and channel side effects for only the fields present in a config patch. */
export function applySourceSideEffects(
  store: StoreDb,
  options: {
    readonly sourceId: ConfiguredSourceId;
    readonly patch: Record<string, unknown>;
    readonly existing: SourceConfigMap;
    readonly next: SourceConfigMap;
    readonly mode: "live" | "local-fixtures";
  },
): void {
  const { sourceId, patch, existing, next, mode } = options;
  const isFixture = mode === "local-fixtures";
  if (sourceId === "mail") {
    const hasMailAccounts =
      "workEnabled" in patch ||
      "workLabel" in patch ||
      "personalEnabled" in patch ||
      "personalLabel" in patch;
    applyMailSideEffects(
      store,
      next.mail,
      existing.mail.startMode !== next.mail.startMode,
      isFixture && hasMailAccounts,
    );
  } else if (sourceId === "calendar" && isFixture) {
    applyCalendarSideEffects(store, patch, next);
  } else if (sourceId === "teams") {
    applyTeamsSideEffects(store, patch, next.teams);
  } else if (sourceId === "slack") {
    applySlackSideEffects(store, patch, next.slack, isFixture);
  }
}
