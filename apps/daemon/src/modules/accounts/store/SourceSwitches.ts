// @effect-diagnostics globalDate:off
import type { ConfiguredSourceId, SourceConfigMap } from "@airdust/contracts";
import { isChatSource } from "@airdust/shared/accounts/chatSources";

import { sqlAll, sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { querySourceConfigs } from "../../agents/store/drafts/AgentDraftQueries.ts";
import { CHAT_SOURCES_SQL } from "../../chat/store/chatSourcesSql.ts";
import { OWN_NOTES_ACCOUNT_ID } from "../../notes/store/OwnNotes.ts";

type FolderSource = "notes" | "reminders";

/** Chat conversations that were switched off by hand, as opposed to left. */
export const SWITCHED_OFF_CHATS_SQL = `
  SELECT choice.key FROM source_settings s, json_each(s.config_json) source,
         json_each(source.value, '$.choices') choice
  WHERE s.id = 'default' AND source.key IN (${CHAT_SOURCES_SQL}) AND choice.value = 0`;

/** Chat conversations that have an explicit on or off choice saved in Settings. */
export const CHOSEN_CHATS_SQL = `
  SELECT choice.key FROM source_settings s, json_each(s.config_json) source,
         json_each(source.value, '$.choices') choice
  WHERE s.id = 'default' AND source.key IN (${CHAT_SOURCES_SQL})`;

/** Chat sources whose direct messages and mentions stay out of the inbox. */
export const QUIET_CHAT_SOURCES_SQL = `
  SELECT source.key FROM source_settings s, json_each(s.config_json) source
  WHERE s.id = 'default' AND source.key IN (${CHAT_SOURCES_SQL})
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

/** Lists the accounts of a source that are on, or off. Notes made in Airdust itself do not count. */
export function listAccountIds(
  store: StoreDb,
  sourceId: ConfiguredSourceId,
  enabled: boolean,
): Array<string> {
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
  const configs = querySourceConfigs(store.db);
  const { offAccountIds = [], lastOnAccountId } = configs[sourceId];
  const off = listAccountIds(store, sourceId, false);
  const remembered = off.filter((id) => offAccountIds.includes(id));
  if (remembered.length > 0 || listAccountIds(store, sourceId, true).length > 0) return remembered;
  if (
    sourceId === "calendar" &&
    hasSampleCalendars(store) &&
    (configs.calendar.cals.teams ||
      offAccountIds.includes("calendar:teams") ||
      lastOnAccountId === "calendar:teams")
  ) {
    return [];
  }
  const last = off.filter((id) => id === lastOnAccountId);
  return last.length > 0 ? last : off;
}

function isVisibleSampleCalendar(id: string, cals: SourceConfigMap["calendar"]["cals"]): boolean {
  if (id === "calendar:work") return cals.work;
  if (id === "calendar:personal") return cals.personal;
  return true;
}

function planSampleCalendarToggle(
  configs: SourceConfigMap,
  changed: ReadonlyArray<string>,
  enabled: boolean,
) {
  const { cals, offAccountIds, lastOnAccountId } = configs.calendar;
  const rememberedChanged = enabled
    ? changed
    : changed.filter((id) => isVisibleSampleCalendar(id, cals));
  const wasTeamsRemembered =
    offAccountIds?.includes("calendar:teams") === true ||
    (enabled && changed.length === 0 && lastOnAccountId === "calendar:teams");
  const toggleTeams = enabled ? wasTeamsRemembered : cals.teams;
  const rememberedTeams = !enabled && (toggleTeams || wasTeamsRemembered) ? ["calendar:teams"] : [];
  return { rememberedChanged, toggleTeams, rememberedTeams };
}

let calendarDisableGen = 0;

/** Monotonic count of explicit Calendar disable actions, used to avoid overwriting mid-prompt skips. */
export function getCalendarDisableGen(): number {
  return calendarDisableGen;
}

/** Switches a whole source off, or on again with the accounts it had. */
export function setSourceEnabled(
  store: StoreDb,
  sourceId: ConfiguredSourceId,
  enabled: boolean,
): void {
  if (sourceId === "calendar" && !enabled) calendarDisableGen += 1;
  const configs = querySourceConfigs(store.db);
  const changed = enabled
    ? findAccountsToRestore(store, sourceId)
    : listAccountIds(store, sourceId, true);
  const stillOff = listAccountIds(store, sourceId, false).filter((id) =>
    configs[sourceId].offAccountIds?.includes(id),
  );
  const isSampleCalendar = sourceId === "calendar" && hasSampleCalendars(store);
  const samplePlan = isSampleCalendar
    ? planSampleCalendarToggle(configs, changed, enabled)
    : { rememberedChanged: changed, toggleTeams: false, rememberedTeams: [] as Array<string> };
  store.transaction(() => {
    const update = store.db.prepare(`UPDATE accounts SET enabled = ? WHERE id = ?`);
    for (const id of changed) update.run(enabled ? 1 : 0, id);
    writeSourceConfigs(store, {
      ...configs,
      [sourceId]: {
        ...configs[sourceId],
        isOff: !enabled,
        offAccountIds: enabled
          ? []
          : [...stillOff, ...samplePlan.rememberedChanged, ...samplePlan.rememberedTeams],
        ...(enabled ? { lastOnAccountId: undefined } : {}),
      },
    });
    if (sourceId === "calendar") {
      const toneToggles: Array<readonly [string, boolean]> = changed.map((id) => [id, enabled]);
      if (samplePlan.toggleTeams) toneToggles.push(["calendar:teams", enabled]);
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
    whatsapp: { ...configs.whatsapp, choices: prune(configs.whatsapp.choices) },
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

/** Clears the whole-source off flag and remembered fallback once one of its accounts is turned on. */
export function clearSourceOff(store: StoreDb, accountId: string): void {
  const configs = querySourceConfigs(store.db);
  const source = sqlGet<{ readonly source: string }>(
    store.db,
    `SELECT source FROM accounts WHERE id = ?`,
    accountId,
  )?.source;
  if (source === undefined || !Object.hasOwn(configs, source)) return;
  const sourceId = source as ConfiguredSourceId;
  const current = configs[sourceId];
  const hasRemembered = (current.offAccountIds?.length ?? 0) > 0;
  if (current.isOff !== true && !hasRemembered && current.lastOnAccountId === undefined) return;
  writeSourceConfigs(store, {
    ...configs,
    [sourceId]: { ...current, isOff: false, offAccountIds: [], lastOnAccountId: undefined },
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
  if (!isChatSource(sourceId) && !isFolderSource(sourceId)) {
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
