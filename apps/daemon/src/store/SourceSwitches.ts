// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type { ConfiguredSourceId, SourceConfigMap, SourcePartView } from "@airdust/contracts";

import { querySourceConfigs } from "./AgentDraftQueries.ts";
import { type FolderSource, readFolderParts } from "./FolderPartInventory.ts";
import { OWN_NOTES_ACCOUNT_ID } from "./OwnNotes.ts";
import { sqlAll, sqlGet } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

type ChatSource = "teams" | "slack";

/** Chat conversations that were switched off by hand, as opposed to left. */
export const SWITCHED_OFF_CHATS_SQL = `
  SELECT choice.key FROM source_settings s, json_each(s.config_json) source,
         json_each(source.value, '$.choices') choice
  WHERE s.id = 'default' AND source.key IN ('teams', 'slack') AND choice.value = 0`;

/** Chat conversations that have an explicit on or off choice saved in Settings. */
export const CHOSEN_CHATS_SQL = `
  SELECT choice.key FROM source_settings s, json_each(s.config_json) source,
         json_each(source.value, '$.choices') choice
  WHERE s.id = 'default' AND source.key IN ('teams', 'slack')`;

/** Chat sources whose direct messages and mentions stay out of the inbox. */
export const QUIET_CHAT_SOURCES_SQL = `
  SELECT source.key FROM source_settings s, json_each(s.config_json) source
  WHERE s.id = 'default' AND source.key IN ('teams', 'slack')
    AND json_extract(source.value, '$.channels.dms') = 0`;

/** Stores the configuration of every source together. */
export function writeSourceConfigs(store: StoreDb, configs: SourceConfigMap): void {
  store.db
    .prepare(
      `INSERT INTO source_settings(id, config_json, updated_at) VALUES ('default', ?, ?)
       ON CONFLICT(id) DO UPDATE SET config_json = excluded.config_json, updated_at = excluded.updated_at`,
    )
    .run(JSON.stringify(configs), Date.now());
}

function listAccountIds(store: StoreDb, sourceId: ConfiguredSourceId, enabled: boolean) {
  return sqlAll<{ readonly id: string }>(
    store.db,
    `SELECT id FROM accounts WHERE source = ? AND enabled = ? AND id NOT LIKE '%:detected' AND id <> ?`,
    sourceId,
    enabled ? 1 : 0,
    OWN_NOTES_ACCOUNT_ID,
  ).map((row) => row.id);
}

function hasSampleCalendars(store: StoreDb): boolean {
  return (
    sqlGet<{ readonly n: number }>(
      store.db,
      `SELECT 1 AS n FROM accounts WHERE id IN ('calendar:work', 'calendar:personal') LIMIT 1`,
    ) !== undefined
  );
}

/** The accounts to switch on with a source: the ones it had, or all when it never had any. */
function findAccountsToRestore(store: StoreDb, sourceId: ConfiguredSourceId): Array<string> {
  const { offAccountIds = [], lastOnAccountId } = querySourceConfigs(store.db)[sourceId];
  const off = listAccountIds(store, sourceId, false);
  const remembered = off.filter((id) => offAccountIds.includes(id));
  if (remembered.length > 0 || listAccountIds(store, sourceId, true).length > 0) return remembered;
  if (
    sourceId === "calendar" &&
    hasSampleCalendars(store) &&
    (offAccountIds.includes("calendar:teams") || lastOnAccountId === "calendar:teams")
  ) {
    return [];
  }
  const last = off.filter((id) => id === lastOnAccountId);
  return last.length > 0 ? last : off;
}

/** Switches a whole source off, or on again with the accounts it had. */
export function setSourceEnabled(
  store: StoreDb,
  sourceId: ConfiguredSourceId,
  enabled: boolean,
): void {
  const configs = querySourceConfigs(store.db);
  const changed = enabled
    ? findAccountsToRestore(store, sourceId)
    : listAccountIds(store, sourceId, true);
  const stillOff = listAccountIds(store, sourceId, false).filter((id) =>
    configs[sourceId].offAccountIds?.includes(id),
  );
  const isSampleCalendar = sourceId === "calendar" && hasSampleCalendars(store);
  const wasTeamsRemembered =
    isSampleCalendar &&
    (configs.calendar.offAccountIds?.includes("calendar:teams") === true ||
      (enabled && changed.length === 0 && configs.calendar.lastOnAccountId === "calendar:teams"));
  const toggleTeamsMeetings =
    isSampleCalendar && (enabled ? wasTeamsRemembered : configs.calendar.cals.teams);
  const rememberedTeams =
    !enabled && (toggleTeamsMeetings || wasTeamsRemembered) ? ["calendar:teams"] : [];
  store.transaction(() => {
    const update = store.db.prepare(`UPDATE accounts SET enabled = ? WHERE id = ?`);
    for (const id of changed) update.run(enabled ? 1 : 0, id);
    writeSourceConfigs(store, {
      ...configs,
      [sourceId]: {
        ...configs[sourceId],
        isOff: !enabled,
        offAccountIds: enabled ? [] : [...stillOff, ...changed, ...rememberedTeams],
      },
    });
    if (sourceId === "calendar") {
      const toneToggles: Array<readonly [string, boolean]> = changed.map((id) => [id, enabled]);
      if (toggleTeamsMeetings) toneToggles.push(["calendar:teams", enabled]);
      syncSampleCalendarTones(store, toneToggles);
    }
  });
  store.bumpRevision();
}

/** Removes saved channel choices for containers the user has left on the provider. */
export function forgetChatChoices(store: StoreDb, containerIds: ReadonlyArray<string>): boolean {
  if (containerIds.length === 0) return false;
  const configs = querySourceConfigs(store.db);
  const dropped = new Set(containerIds);
  let hasChanged = false;
  const prune = (choices: Readonly<Record<string, boolean>> | undefined) => {
    if (choices === undefined) return choices;
    const entries = Object.entries(choices).filter(([id]) => !dropped.has(id));
    if (entries.length !== Object.keys(choices).length) hasChanged = true;
    return Object.fromEntries(entries);
  };
  const next: SourceConfigMap = {
    ...configs,
    teams: { ...configs.teams, choices: prune(configs.teams.choices) },
    slack: { ...configs.slack, choices: prune(configs.slack.choices) },
  };
  if (hasChanged) writeSourceConfigs(store, next);
  return hasChanged;
}

/** Keeps sample calendar tone flags aligned when a sample calendar account is toggled in Settings. */
export function syncSampleCalendarTones(
  store: StoreDb,
  toggles: ReadonlyArray<readonly [string, boolean]>,
): void {
  const configs = querySourceConfigs(store.db);
  const cals = { ...configs.calendar.cals };
  let hasChanged = false;
  for (const [accountId, enabled] of toggles) {
    if (accountId === "calendar:work" && cals.work !== enabled) {
      cals.work = enabled;
      hasChanged = true;
    } else if (accountId === "calendar:personal" && cals.personal !== enabled) {
      cals.personal = enabled;
      hasChanged = true;
    } else if (accountId === "calendar:teams" && cals.teams !== enabled) {
      cals.teams = enabled;
      hasChanged = true;
    }
  }
  if (hasChanged) {
    writeSourceConfigs(store, { ...configs, calendar: { ...configs.calendar, cals } });
  }
}

/** Clears the whole-source off flag once one of its accounts is switched back on directly. */
export function clearSourceOff(store: StoreDb, accountId: string): void {
  const configs = querySourceConfigs(store.db);
  const source = sqlGet<{ readonly source: string }>(
    store.db,
    `SELECT source FROM accounts WHERE id = ?`,
    accountId,
  )?.source;
  if (source === undefined || !Object.hasOwn(configs, source)) return;
  const sourceId = source as ConfiguredSourceId;
  if (configs[sourceId].isOff !== true) return;
  writeSourceConfigs(store, {
    ...configs,
    [sourceId]: { ...configs[sourceId], isOff: false },
  });
}

/** Remembers an account that is switched off by itself, when it is the last one of its source. */
export function rememberLastAccount(store: StoreDb, accountId: string): void {
  const configs = querySourceConfigs(store.db);
  const source = sqlGet<{ readonly source: string }>(
    store.db,
    `SELECT source FROM accounts WHERE id = ?`,
    accountId,
  )?.source;
  if (source === undefined || !Object.hasOwn(configs, source)) return;
  const sourceId = source as ConfiguredSourceId;
  if (listAccountIds(store, sourceId, true).join() !== accountId) return;
  writeSourceConfigs(store, {
    ...configs,
    [sourceId]: { ...configs[sourceId], lastOnAccountId: accountId },
  });
}

/** Switches one channel, notes folder or list of reminders on or off. */
export function setSourcePartEnabled(
  store: StoreDb,
  part: { readonly sourceId: string; readonly partId: string; readonly enabled: boolean },
): void {
  const { sourceId, partId, enabled } = part;
  if (partId === "") throw new Error("Choose what to switch on or off");
  if (sourceId !== "teams" && sourceId !== "slack" && !isFolderSource(sourceId)) {
    throw new Error(`Nothing in ${sourceId} can be switched on or off by itself`);
  }
  const configs = querySourceConfigs(store.db);
  const section = configs[sourceId];
  store.transaction(() => {
    writeSourceConfigs(store, {
      ...configs,
      [sourceId]: { ...section, choices: { ...section.choices, [partId]: enabled } },
    });
    if (isFolderSource(sourceId)) return;
    store.db
      .prepare(`UPDATE containers SET is_included = ? WHERE id = ? AND source = ?`)
      .run(enabled ? 1 : 0, partId, sourceId);
  });
  store.bumpRevision();
}

function isFolderSource(sourceId: string): sourceId is FolderSource {
  return sourceId === "notes" || sourceId === "reminders";
}

function listChannels(
  db: DatabaseSync,
  sourceId: ChatSource,
  isFixture: boolean,
): Array<SourcePartView> {
  const rows = sqlAll<{
    readonly id: string;
    readonly name: string;
    readonly workspace_name: string;
    readonly is_included: number;
  }>(
    db,
    `SELECT c.id, c.name, c.workspace_name, c.is_included
     FROM containers c JOIN accounts a ON a.id = c.account_id
     WHERE c.source = ?1 AND c.kind = 'channel'
       AND (a.enabled = 1 OR NOT EXISTS (SELECT 1 FROM accounts WHERE source = ?1 AND enabled = 1))
       AND (?2 = 1 OR c.is_included = 1 OR c.id IN (${SWITCHED_OFF_CHATS_SQL}))
     ORDER BY c.workspace_name, c.name`,
    sourceId,
    isFixture ? 1 : 0,
  );
  const hasOneTeam = new Set(rows.map((row) => row.workspace_name)).size <= 1;
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    note: hasOneTeam ? undefined : row.workspace_name,
    isOn: row.is_included === 1,
  }));
}

/** Lists the channels, folders or lists of a source, including those that are switched off. */
export function querySourceParts(
  db: DatabaseSync,
  sourceId: string,
  isFolderOn: (sourceId: FolderSource, name: string, key: string) => boolean,
  isFixture = false,
): Array<SourcePartView> {
  if (sourceId === "teams" || sourceId === "slack") return listChannels(db, sourceId, isFixture);
  if (!isFolderSource(sourceId)) return [];
  const parts = readFolderParts(db, sourceId);
  const nameCounts = new Map<string, number>();
  const nameAccountCounts = new Map<string, number>();
  for (const part of parts) {
    nameCounts.set(part.name, (nameCounts.get(part.name) ?? 0) + 1);
    const pairKey = `${part.name}\0${part.account ?? ""}`;
    nameAccountCounts.set(pairKey, (nameAccountCounts.get(pairKey) ?? 0) + 1);
  }
  const seenPairRank = new Map<string, number>();
  return parts.map(({ id, name, count, account }) => {
    const isDuplicate = (nameCounts.get(name) ?? 0) > 1;
    const pairKey = `${name}\0${account ?? ""}`;
    const isSameAccountDup = (nameAccountCounts.get(pairKey) ?? 0) > 1;
    const rank = (seenPairRank.get(pairKey) ?? 0) + 1;
    seenPairRank.set(pairKey, rank);
    const countText = count.toLocaleString("en-US");
    let disambiguator = account ?? `Account ${String(rank)}`;
    if (isSameAccountDup && account !== undefined) {
      disambiguator = `${account} #${String(rank)}`;
    }
    return {
      id,
      name,
      note: isDuplicate ? `${disambiguator} · ${countText}` : countText,
      isOn: isFolderOn(sourceId, name, id),
    };
  });
}
