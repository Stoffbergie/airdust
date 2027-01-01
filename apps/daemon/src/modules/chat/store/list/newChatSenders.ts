import type { DatabaseSync } from "node:sqlite";

import type { AvatarTint, ChatSourceId } from "@airdust/contracts";
import { buildSenderVisual } from "@airdust/shared/people/senderVisual";

import { sqlAll } from "../../../../store/queryRows.ts";
import { toPersonKey } from "../../../people/store/personPictures.ts";
import { readPresenceObservation } from "../../../presence/store/peoplePresence.ts";
import { FROM_APP_FLAG, readAuthorId } from "../messages/chatAuthorId.ts";
import { type AccountPerson, pickNewerPresence } from "../people/newChatPeople.ts";

export interface ChatAccountRow {
  readonly id: string;
  readonly source: ChatSourceId;
  readonly label: string;
  readonly display_name: string;
}

interface SenderRow {
  readonly sender_subject_id: string;
  readonly flags_mask: number;
  readonly sender_name: string;
  readonly sender_email: string;
  readonly sender_initials: string | null;
  readonly sender_tint: string | null;
  readonly sender_avatar_url: string | null;
  readonly last_ms: number;
}

/** An id of WhatsApp looks like an address, but nobody can be mailed there. */
const WHATSAPP_ID_RE = /@(?:s\.whatsapp\.net|lid|g\.us)$/;

export function normalizeEmail(value: string | null | undefined): string | undefined {
  const clean = value?.trim().toLowerCase() ?? "";
  return clean.includes("@") && !WHATSAPP_ID_RE.test(clean) ? clean : undefined;
}

function findMatchingKey(
  byKey: ReadonlyMap<string, AccountPerson>,
  email: string | undefined,
  name: string,
): string | undefined {
  const lowerName = name.toLowerCase();
  for (const [key, person] of byKey) {
    if (email !== undefined && person.email === email) return key;
    if (person.name.toLowerCase() === lowerName) return key;
  }
  return undefined;
}

function buildSenderPerson(
  account: ChatAccountRow,
  row: SenderRow,
  personId: string,
  email: string | undefined,
): AccountPerson {
  const visual = buildSenderVisual(row.sender_name);
  const seen = readPresenceObservation(account.id, personId);
  return {
    accountId: account.id,
    source: account.source,
    workspaceName: account.label || account.display_name,
    personId,
    name: row.sender_name,
    email,
    initials: row.sender_initials || visual.initials,
    tint: (row.sender_tint as AvatarTint | null) ?? visual.tint,
    avatarUrl: row.sender_avatar_url ?? undefined,
    presence: seen?.presence ?? "unknown",
    presenceAtMs: seen?.atMs ?? 0,
    lastMs: row.last_ms,
  };
}

function mergeSenderRow(
  account: ChatAccountRow,
  excludedKeys: ReadonlySet<string>,
  row: SenderRow,
  byKey: Map<string, AccountPerson>,
): void {
  const email = normalizeEmail(row.sender_email);
  const authorId = readAuthorId({
    account_id: account.id,
    sender_subject_id: row.sender_subject_id,
    is_self: 0,
    flags_mask: row.flags_mask,
  });
  if (authorId !== undefined && excludedKeys.has(authorId)) return;
  let matched: string | undefined;
  if (authorId !== undefined) {
    matched = byKey.has(authorId) ? authorId : undefined;
  } else {
    matched = findMatchingKey(byKey, email, row.sender_name);
  }
  if (matched !== undefined) {
    const current = byKey.get(matched);
    if (current === undefined) return;
    const seen = readPresenceObservation(account.id, current.personId);
    const resolved =
      seen === undefined
        ? current
        : pickNewerPresence(current, { presence: seen.presence, presenceAtMs: seen.atMs });
    byKey.set(matched, {
      ...current,
      email: current.email ?? email,
      avatarUrl: current.avatarUrl ?? row.sender_avatar_url ?? undefined,
      presence: resolved.presence,
      presenceAtMs: resolved.presenceAtMs,
      lastMs: Math.max(current.lastMs, row.last_ms),
    });
    return;
  }
  if (authorId === undefined) return;
  byKey.set(authorId, buildSenderPerson(account, row, authorId, email));
}

/** Messages of others in the chats of one account. The index of chat names holds all of this. */
const WRITTEN_BY_OTHERS_SQL = `container_id IN (SELECT id FROM containers WHERE account_id = ?1)
  AND (flags_mask & 8) = 0 AND (flags_mask & ${String(FROM_APP_FLAG)}) = 0`;
const HAS_NAME_SQL = `sender_name != '' AND lower(sender_name) != 'unknown person'`;

/** Finds the newest message under a name of everyone who wrote, chat by chat before all together. */
const NEWEST_NAMED_SQL = `
  WITH in_chat AS (
    SELECT rowid AS row, MAX(created_at) AS last_ms, lower(sender_subject_id) AS person
    FROM items WHERE ${WRITTEN_BY_OTHERS_SQL} AND ${HAS_NAME_SQL} AND sender_subject_id != ''
    GROUP BY container_id, sender_subject_id
    UNION ALL
    SELECT rowid, MAX(created_at), lower(sender_name)
    FROM items WHERE ${WRITTEN_BY_OTHERS_SQL} AND ${HAS_NAME_SQL} AND sender_subject_id = ''
    GROUP BY lower(sender_name)
  ), newest AS (SELECT row, MAX(last_ms) AS last_ms, person FROM in_chat GROUP BY person)
  SELECT sender_subject_id, flags_mask, sender_name, sender_email, sender_initials, sender_tint,
         sender_avatar_url, last_ms
  FROM newest JOIN items ON items.rowid = newest.row ORDER BY person`;

/** Merges message senders into the account's directory, preferring the latest real display name. */
export function mergeSenderPeople(
  db: DatabaseSync,
  account: ChatAccountRow,
  excludedKeys: ReadonlySet<string>,
  byKey: Map<string, AccountPerson>,
): void {
  const latestRows = sqlAll<{ readonly sid: string; readonly last_ms: number }>(
    db,
    `SELECT lower(sender_subject_id) AS sid, MAX(last_ms) AS last_ms FROM (
       SELECT sender_subject_id, MAX(created_at) AS last_ms FROM items
       WHERE ${WRITTEN_BY_OTHERS_SQL} AND sender_subject_id != ''
       GROUP BY container_id, sender_subject_id)
     GROUP BY lower(sender_subject_id)`,
    account.id,
  );
  const latestBySid = new Map<string, number>();
  for (const row of latestRows) {
    const key = toPersonKey(row.sid);
    latestBySid.set(key, Math.max(latestBySid.get(key) ?? 0, row.last_ms));
  }
  const rows = sqlAll<SenderRow>(db, NEWEST_NAMED_SQL, account.id);
  for (const row of rows) {
    const latestMs =
      row.sender_subject_id.length > 0
        ? (latestBySid.get(toPersonKey(row.sender_subject_id)) ?? row.last_ms)
        : row.last_ms;
    mergeSenderRow(
      account,
      excludedKeys,
      { ...row, last_ms: Math.max(row.last_ms, latestMs) },
      byKey,
    );
  }
  for (const [key, person] of byKey) {
    const latestMs = person.personId === undefined ? undefined : latestBySid.get(person.personId);
    if (latestMs !== undefined && latestMs > person.lastMs) {
      byKey.set(key, { ...person, lastMs: latestMs });
    }
  }
}
