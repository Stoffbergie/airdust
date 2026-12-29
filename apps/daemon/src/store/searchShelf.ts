// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type { CalendarAttendeeView } from "@airdust/contracts";
import { toComparedTitle } from "@airdust/shared/calendarLayout";
import { findVideoCallUrl, unwrapLink } from "@airdust/shared/calendarLinks";

import { dropOccurrenceMark } from "../adapters/calendar/inviteInbox.ts";
import { type CalendarRowSql, listAllCalendarRows } from "./CalendarQueries.ts";
import { toPlainDescription } from "./eventDescription.ts";
import { readKnownPeople } from "./knownPeople.ts";
import { type FindPictureUrl, readPictureUrls } from "./personPictures.ts";
import { DAY_MS, parseJsonSafe, sqlAll, sqlGet } from "./queryRows.ts";
import { readRepeatedChats, type RepeatedChats } from "./repeatedChats.ts";
import { buildVisibleItemCondition } from "./SearchEntityQueries.ts";
import type { KnownPerson } from "./searchPeople.ts";
import { foldText } from "./searchText.ts";

const OVERLAY_WINDOW_MS = 2 * DAY_MS;

/** An event with its text ready to compare. */
export interface ShelvedEvent {
  readonly id: string;
  readonly accountId: string;
  readonly eventKey: string;
  /** The same for its copies in other calendars, which can each have an id of their own. */
  readonly copyKey: string;
  readonly seriesKey: string;
  readonly canAnswer: boolean;
  readonly canEdit: boolean;
  readonly rawTitle: string;
  readonly organizerName: string;
  readonly organizerEmail: string;
  readonly organizerEmailFolded: string;
  readonly isAllDay: boolean;
  readonly durationMinutes: number;
  readonly start_at: number;
  readonly end_at: number;
  readonly is_cancelled: number;
  readonly title: string;
  readonly organizer: string;
  /** Separate searchable fields so quoted phrases do not span unrelated columns. */
  readonly fields: ReadonlyArray<string>;
}

/** A file with its text ready to compare. */
export interface ShelvedFile {
  readonly id: string;
  readonly accountId: string;
  readonly chatId: string | null;
  readonly createdAt: number;
  readonly name: string;
  readonly extension: string;
  readonly sender: string;
  readonly senderEmail: string;
  readonly chatName: string;
}

/** A chat with its text ready to compare. */
export interface ShelvedChat {
  readonly id: string;
  readonly accountId: string;
  readonly name: string;
  readonly topic: string;
  readonly workspace: string;
}

/** What is not in the full-text index, kept in memory because typing compares it on every key. */
export interface SearchShelf {
  readonly events: ReadonlyArray<ShelvedEvent>;
  readonly files: ReadonlyArray<ShelvedFile>;
  /** Everyone with mail or a chat of their own. */
  readonly people: ReadonlyArray<KnownPerson>;
  /** Also everyone chat accounts know but have no chat with. A connection does not search by them. */
  readonly peopleAndStrangers: ReadonlyArray<KnownPerson>;
  readonly chats: ReadonlyArray<ShelvedChat>;
  readonly repeatedChats: RepeatedChats;
  readonly findPicture: FindPictureUrl;
}

type EventText = Pick<ShelvedEvent, "title" | "organizer" | "fields"> & { readonly call: string };

/** Remembers prepared text for as long as each new reading still asks for it. */
class PreparedTexts<Prepared> {
  private before = new Map<string, Prepared>();
  private current = new Map<string, Prepared>();

  startReading(): void {
    this.before = this.current;
    this.current = new Map();
  }

  read(key: string, prepare: () => Prepared): Prepared {
    const known = this.current.get(key) ?? this.before.get(key) ?? prepare();
    this.current.set(key, known);
    return known;
  }
}

function prepareEventText(row: CalendarRowSql): EventText {
  const attendees = parseJsonSafe<ReadonlyArray<CalendarAttendeeView>>(row.attendees_json, []);
  const organizer = foldText(row.organizer_name);
  const place = foldText(row.location_name ?? "");
  const description = foldText(toPlainDescription(row.description));
  const title = foldText(row.title);
  const fields = [
    title,
    organizer,
    foldText(row.organizer_email),
    ...attendees.map(({ name }) => foldText(name)),
    place,
    description,
  ].filter((field) => field !== "");
  const callUrl = findVideoCallUrl({
    joinUrl: row.join_url ?? undefined,
    locationName: row.location_name ?? undefined,
    description: row.description,
    isCancelled: false,
  });
  return { title, organizer, fields, call: unwrapLink(callUrl ?? "") };
}

const eventTexts = new PreparedTexts<EventText>();
const fileTexts = new PreparedTexts<string>();

function toCopyKey(row: CalendarRowSql, call: string): string {
  const { start_at, end_at, is_all_day, is_cancelled } = row;
  const isDeclined = row.rsvp_status === "declined";
  const name = toComparedTitle(row.title) || row.id;
  return [name, start_at, end_at, is_all_day, is_cancelled, isDeclined, call].join("|");
}

function readEvents(db: DatabaseSync): Array<ShelvedEvent> {
  eventTexts.startReading();
  return listAllCalendarRows(db).map((row) => {
    const texts = [
      row.title,
      row.organizer_name,
      row.organizer_email,
      row.location_name,
      row.attendees_json,
      row.description,
      row.join_url,
    ];
    const text = eventTexts.read(texts.join("\n"), () => prepareEventText(row));
    return {
      id: row.id,
      accountId: row.account_id,
      eventKey: `event ${row.ical_uid} ${row.occurrence_key}`,
      copyKey: toCopyKey(row, text.call),
      seriesKey: `${dropOccurrenceMark(row.ical_uid)}|${row.title}`,
      canAnswer: row.rsvp_capability !== "none",
      canEdit: row.can_edit === 1,
      rawTitle: row.title,
      organizerName: row.organizer_name,
      organizerEmail: row.organizer_email,
      organizerEmailFolded: foldText(row.organizer_email),
      isAllDay: row.is_all_day === 1,
      durationMinutes: Math.max(0, Math.round((row.end_at - row.start_at) / 60_000)),
      start_at: row.start_at,
      end_at: row.end_at,
      is_cancelled: row.is_cancelled,
      title: text.title,
      organizer: text.organizer,
      fields: text.fields,
    };
  });
}

function readExtension(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot > 0 && dot < filename.length - 1 ? filename.slice(dot + 1).toLowerCase() : "";
}

function readFiles(db: DatabaseSync): Array<ShelvedFile> {
  fileTexts.startReading();
  const fold = (text: string) => fileTexts.read(text, () => foldText(text));
  return sqlAll<{
    readonly id: string;
    readonly account_id: string;
    readonly container_id: string | null;
    readonly filename: string;
    readonly created_at: number;
    readonly sender_name: string;
    readonly sender_email: string;
    readonly chat_name: string | null;
  }>(
    db,
    `SELECT a.id, a.account_id, a.container_id, a.filename, i.created_at, i.sender_name,
            i.sender_email, c.name AS chat_name
     FROM attachments a JOIN items i ON i.id = a.item_id
     LEFT JOIN containers c ON c.id = a.container_id AND c.kind = 'dm'
     WHERE NOT (a.is_inline = 1 AND a.mime_type LIKE 'image/%')
       AND ${buildVisibleItemCondition("a")}
     ORDER BY i.created_at DESC`,
  ).map((row) => ({
    id: row.id,
    accountId: row.account_id,
    chatId: row.container_id,
    createdAt: row.created_at,
    name: fold(row.filename),
    extension: readExtension(row.filename),
    sender: fold(row.sender_name),
    senderEmail: fold(row.sender_email),
    chatName: fold(row.chat_name ?? ""),
  }));
}

function readChats(db: DatabaseSync): Array<ShelvedChat> {
  return sqlAll<{
    readonly id: string;
    readonly account_id: string;
    readonly kind: string;
    readonly name: string;
    readonly topic: string;
    readonly workspace_name: string;
  }>(
    db,
    `SELECT id, account_id, kind, name, topic, workspace_name FROM containers
     WHERE kind IN ('channel', 'dm') AND is_included = 1`,
  ).map((chat) => ({
    id: chat.id,
    accountId: chat.account_id,
    name: foldText(chat.name),
    topic: foldText(chat.topic),
    workspace: chat.kind === "channel" ? foldText(chat.workspace_name) : "",
  }));
}

/** Changes with every write to the store, by this connection or another one. */
function readStoreVersion(db: DatabaseSync): { readonly others: number; readonly own: number } {
  const others = sqlGet<{ readonly data_version: number }>(db, "PRAGMA data_version");
  const own = sqlGet<{ readonly changes: number }>(db, "SELECT total_changes() AS changes");
  return { others: others?.data_version ?? 0, own: own?.changes ?? 0 };
}

function readNextOverlayExpiryMs(db: DatabaseSync, nowMs: number): number {
  const oldest = sqlGet<{ readonly updated_at: number | null }>(
    db,
    `SELECT min(updated_at) AS updated_at FROM outbox
     WHERE kind LIKE 'teams_meeting_%' AND state = 'confirmed' AND updated_at > ?`,
    nowMs - OVERLAY_WINDOW_MS,
  );
  const at = oldest?.updated_at;
  return at === undefined || at === null ? Infinity : at + OVERLAY_WINDOW_MS;
}

interface KeptShelf {
  readonly version: ReturnType<typeof readStoreVersion>;
  readonly overlayExpiresAtMs: number;
  readonly shelf: SearchShelf;
}

const shelves = new WeakMap<DatabaseSync, KeptShelf>();

function isStillGood(kept: KeptShelf, version: KeptShelf["version"], nowMs: number): boolean {
  return (
    kept.version.own === version.own &&
    kept.version.others === version.others &&
    nowMs < kept.overlayExpiresAtMs
  );
}

/** Reads the events, files, people and chats of every account, again only after the store changed. */
export function readSearchShelf(db: DatabaseSync): SearchShelf {
  const nowMs = Date.now();
  const version = readStoreVersion(db);
  const kept = shelves.get(db);
  if (kept !== undefined && isStillGood(kept, version, nowMs)) return kept.shelf;
  const shelf: SearchShelf = {
    events: readEvents(db),
    files: readFiles(db),
    ...readKnownPeople(db),
    chats: readChats(db),
    repeatedChats: readRepeatedChats(db),
    findPicture: readPictureUrls(db),
  };
  shelves.set(db, {
    version,
    overlayExpiresAtMs: readNextOverlayExpiryMs(db, nowMs),
    shelf,
  });
  return shelf;
}
