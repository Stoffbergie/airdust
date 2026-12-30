import type { WhatsAppMediaRow } from "./whatsappAttachments.ts";

/** The type of a message with a photo. */
export const PHOTO = 1;
/** The longest side of the smaller copy, and what every larger one goes beyond. */
const MAX_COPY_SIDE = 1280;
const MIN_HD_SIDE = 1600;
/** Rounding and trimming change the shape a little. */
const MAX_SHAPE_DIFFERENCE = 0.012;
/** How long after the smaller copy the full photo can come. */
export const MAX_SECONDS_APART = 3;

interface PhotoRow extends WhatsAppMediaRow {
  readonly stanzaId: string;
  readonly isFromMe: number;
  readonly fromJid: string;
  readonly date: number;
}

interface Size {
  readonly longest: number;
  readonly shape: number;
}

function measure({ stanzaId, latitude: height, longitude: width }: PhotoRow): Size | undefined {
  if (stanzaId === "" || !width || !height) return undefined;
  return { longest: Math.max(width, height), shape: width / height };
}

/** Whether these are the smaller and the larger copy of one photo, as far as that can be told. */
function isSamePhoto(copy: PhotoRow, hd: PhotoRow): boolean {
  const [copySize, hdSize] = [measure(copy), measure(hd)];
  if (copySize === undefined || hdSize === undefined) return false;
  const isSameSender = copy.isFromMe === hd.isFromMe && copy.fromJid === hd.fromJid;
  const isSameCaption = copy.text === hd.text && copy.title === hd.title;
  return (
    isSameSender &&
    isSameCaption &&
    copySize.longest <= MAX_COPY_SIDE &&
    hdSize.longest > MIN_HD_SIDE &&
    Math.abs(copySize.shape / hdSize.shape - 1) <= MAX_SHAPE_DIFFERENCE
  );
}

/** Puts the file of the larger copy in the message of the smaller one, once it is on this Mac. */
function useHdFile<Row extends PhotoRow>(copy: Row, hd: Row): Row {
  if (hd.path === "") return copy;
  const { path, smallPath, otherSmallPath, mimeType, sizeBytes, latitude, longitude } = hd;
  return { ...copy, path, smallPath, otherSmallPath, mimeType, sizeBytes, latitude, longitude };
}

/**
 * WhatsApp sends an HD photo as two messages, a smaller copy first, and shows them as one. Joins
 * them in the first, which is the one that is answered, and tells which messages went into it.
 */
export function joinHdPhotos<Row extends PhotoRow>(
  rows: ReadonlyArray<Row>,
): { readonly rows: ReadonlyArray<Row>; readonly joinedIds: ReadonlyArray<string> } {
  const hdByCopyId = new Map<string, Row>();
  const joinedIds: Array<string> = [];
  let recent: ReadonlyArray<Row> = [];
  for (const row of rows.filter(({ type }) => type === PHOTO)) {
    recent = recent.filter(({ date }) => row.date - date <= MAX_SECONDS_APART);
    const copy = recent.find((earlier) => isSamePhoto(earlier, row));
    if (copy === undefined) {
      recent = [...recent, row];
      continue;
    }
    recent = recent.filter((earlier) => earlier !== copy);
    hdByCopyId.set(copy.stanzaId, row);
    joinedIds.push(row.stanzaId);
  }
  const joined = rows
    .filter(({ stanzaId }) => !joinedIds.includes(stanzaId))
    .map((row) => {
      const hd = hdByCopyId.get(row.stanzaId);
      return hd === undefined ? row : useHdFile(row, hd);
    });
  return { rows: joined, joinedIds };
}
