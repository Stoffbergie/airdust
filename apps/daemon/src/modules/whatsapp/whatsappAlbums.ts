import { sqlAll } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";

/** WhatsApp shows this many pictures in a row as one album. */
const ALBUM_FROM = 4;
/** With one caption for all of them, this many are enough. */
const CAPTIONED_ALBUM_FROM = 2;
/** The pictures of an album are sent in one go, so each follows the one before it this soon. */
const SAME_ALBUM_MS = 10_000;
/** More than one album can hold on either side of a picture in it. */
const LOOK_AROUND = 100;

interface NearbyMessage {
  readonly id: string;
  readonly sender: string;
  readonly sentAtMs: number;
  readonly isPicture: number;
  readonly hasCaption: number;
}

const NEARBY_COLUMNS_SQL = `near.id, near.sender_subject_id AS sender, near.created_at AS sentAtMs,
  near.rowid AS place, near.snippet <> '' AS hasCaption, EXISTS (SELECT 1 FROM attachments a
    WHERE a.item_id = near.id AND (a.filename LIKE 'Photo.%' OR a.filename LIKE 'Video.%')
      AND (a.mime_type LIKE 'image/%' OR a.mime_type LIKE 'video/%')) AS isPicture`;

/** Lists the messages around one in its chat, oldest first. */
function listNearby({ db }: StoreDb, itemId: string): ReadonlyArray<NearbyMessage> {
  const side = (isEarlier: boolean) => `SELECT * FROM (SELECT ${NEARBY_COLUMNS_SQL}
    FROM items wanted JOIN items near ON near.container_id = wanted.container_id
      AND (near.created_at, near.rowid) ${isEarlier ? "<=" : ">"} (wanted.created_at, wanted.rowid)
    WHERE wanted.id = ?1
    ORDER BY near.created_at ${isEarlier ? "DESC" : "ASC"}, near.rowid ${isEarlier ? "DESC" : "ASC"}
    LIMIT ${String(LOOK_AROUND)})`;
  return sqlAll<NearbyMessage>(
    db,
    `${side(true)} UNION ALL ${side(false)} ORDER BY sentAtMs, place`,
    itemId,
  );
}

function areInOneAlbum(one: NearbyMessage | undefined, next: NearbyMessage | undefined): boolean {
  if (one === undefined || next === undefined) return false;
  const isSentTogether = next.sentAtMs - one.sentAtMs <= SAME_ALBUM_MS;
  return (
    one.isPicture === 1 && next.isPicture === 1 && one.sender === next.sender && isSentTogether
  );
}

/**
 * Whether WhatsApp shows a message as part of an album. Its pictures cannot be told apart there, so
 * none of them can be quoted.
 */
export function isInWhatsAppAlbum(store: StoreDb, itemId: string): boolean {
  const nearby = listNearby(store, itemId);
  const place = nearby.findIndex(({ id }) => id === itemId);
  let first = place;
  while (areInOneAlbum(nearby[first - 1], nearby[first])) first -= 1;
  let last = place;
  while (areInOneAlbum(nearby[last], nearby[last + 1])) last += 1;
  const pictures = nearby.slice(first, last + 1);
  const captionCount = pictures.filter(({ hasCaption }) => hasCaption === 1).length;
  if (captionCount > 1) return false;
  return pictures.length >= (captionCount === 1 ? CAPTIONED_ALBUM_FROM : ALBUM_FROM);
}
