import type { WrittenText } from "@airdust/contracts";

import { sqlAll } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import {
  readChatContainerMeta,
  updateChatContainerMeta,
} from "../../chat/list/chatContainerMeta.ts";
import { nameOwnEmoji } from "../../emoji/ownEmojiInText.ts";
import {
  addOwnEmoji,
  listOwnEmojiPictures,
  type OwnEmoji,
} from "../../emoji/store/storedOwnEmoji.ts";
import { readPictureResponse } from "../../files/pictureResponse.ts";
import { escapeHtml } from "../../outbox/writtenHtml.ts";
import type { PersonPicture } from "../../people/store/personPictures.ts";
import { requestTeams, type TeamsApiDeps, type TeamsAuthSession } from "../teamsApi.ts";
import { COMPANY_EMOJI_TYPE, readCompanyEmojiKey } from "./teamsElements.ts";
import { runOnceForAccount } from "./teamsStoredMessages.ts";

const PICTURE_TIMEOUT_MS = 15_000;
const PICTURE_ID = /\/objects\/([^/"]+)\/views\/imgt\d*_anim/;

/** What Teams calls each emoji of a company that is known here, by its name. */
export function readCompanyEmojiKeys(
  store: StoreDb,
  accountId: string,
): ReadonlyMap<string, string> {
  const known = listOwnEmojiPictures(store.db, accountId);
  return new Map(known.map(({ name, pictureUrl }) => [name, pictureUrl]));
}

/** Marks the emoji of a company that a text has as `:name:`, so that they get drawn. */
export function nameCompanyEmoji(written: WrittenText, names: Iterable<string>): WrittenText {
  return nameOwnEmoji(
    written,
    [...names].map((name) => `:${name}:`),
  );
}

function toPictureUrl({ mediaService }: TeamsAuthSession, pictureId: string): string {
  return `${mediaService}/v1/objects/${pictureId}/views/imgt2_anim`;
}

/** Asks Teams for the picture of an emoji a company made, or nothing when it is no picture. */
export async function fetchCompanyEmojiPicture(
  session: TeamsAuthSession,
  key: string,
  signal?: AbortSignal,
  deps?: TeamsApiDeps,
): Promise<PersonPicture | undefined> {
  const emoji = readCompanyEmojiKey(key);
  if (emoji === undefined) return undefined;
  const url = toPictureUrl(session, emoji.pictureId);
  const timeout = AbortSignal.timeout(PICTURE_TIMEOUT_MS);
  const untilDone = signal === undefined ? timeout : AbortSignal.any([timeout, signal]);
  const request = { operation: "emoji", url, signIn: "file", signal: untilDone } as const;
  return readPictureResponse(await requestTeams(session, request, deps));
}

/** Writes emoji of a company the way Teams puts them in a message, by their name. */
export function drawCompanyEmoji(
  session: TeamsAuthSession,
  keys: ReadonlyMap<string, string>,
): ReadonlyMap<string, string> {
  const drawn = new Map<string, string>();
  for (const key of keys.values()) {
    const emoji = readCompanyEmojiKey(key);
    if (emoji === undefined) continue;
    const src = escapeHtml(toPictureUrl(session, emoji.pictureId));
    const picture = `<img alt="${emoji.name}" itemid="${key}" itemtype="${COMPANY_EMOJI_TYPE}" src="${src}" style="width:20px;height:20px;">`;
    drawn.set(emoji.name, `<span contenteditable="false">${picture}</span>`);
  }
  return drawn;
}

/** Finds the emoji of a company among the reactions stored here, the latest use last. */
function listReactedEmoji(store: StoreDb, accountId: string): ReadonlyArray<OwnEmoji> {
  const rows = sqlAll<{ readonly key: string }>(
    store.db,
    `SELECT r.value ->> '$.key' AS key FROM items i JOIN json_each(i.reactions_json) r
     WHERE i.account_id = ? AND instr(i.reactions_json, ';') > 0
     ORDER BY i.created_at`,
    accountId,
  );
  return rows.flatMap(({ key }) => {
    const emoji = readCompanyEmojiKey(key);
    return emoji === undefined ? [] : [{ name: emoji.name, pictureUrl: key }];
  });
}

/**
 * Has the next sync read a chat again, back to a message that is stored here already. What is
 * before the part that is all here can be cleaned up, and is read again when someone scrolls
 * there.
 */
function readAgainFrom(store: StoreDb, containerId: string, fromMs: number): void {
  const { completeFromMs = 0, completeToMs = 0 } = readChatContainerMeta(store, containerId);
  if (fromMs < completeFromMs) return;
  updateChatContainerMeta(store, containerId, {
    activityKey: undefined,
    completeToMs: Math.min(completeToMs, fromMs - 1),
  });
}

/**
 * Learns once which emoji of a company the messages already here use. Those with one in their text
 * hold it as a picture file, so their chats are read again.
 */
export function learnStoredCompanyEmoji(store: StoreDb, accountId: string): void {
  runOnceForAccount(store, accountId, "teams_company_emoji_v1", () => {
    const files = sqlAll<{
      readonly container_id: string;
      readonly created_at: number;
      readonly filename: string;
      readonly storage_ref: string;
    }>(
      store.db,
      `SELECT container_id, created_at, filename, storage_ref FROM attachments
       WHERE account_id = ? AND source = 'teams' AND storage_ref LIKE '%/views/imgt%_anim%'
       ORDER BY created_at`,
      accountId,
    );
    const written = files.flatMap(({ filename, storage_ref }) => {
      const key = `${filename};${PICTURE_ID.exec(storage_ref)?.[1] ?? ""}`;
      return readCompanyEmojiKey(key) === undefined ? [] : [{ name: filename, pictureUrl: key }];
    });
    const used = [...written, ...listReactedEmoji(store, accountId)];
    if (addOwnEmoji(store.db, accountId, used)) store.bumpRevision();
    for (const { container_id, created_at } of files) {
      readAgainFrom(store, container_id, created_at);
    }
  });
}
