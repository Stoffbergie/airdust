import {
  decodeLosslessBlob,
  type EncodedBlob,
  encodeLosslessBlob,
} from "../../../../store/blobCodec.ts";

/** What a stored message says besides the text its row shows. */
export interface MessageBody {
  readonly [kept: string]: unknown;
  readonly text?: string | undefined;
  readonly blocks?: ReadonlyArray<unknown> | undefined;
  readonly links?: ReadonlyArray<unknown> | undefined;
}

function toPlainBlocks(shownText: string): ReadonlyArray<unknown> {
  return shownText === "" ? [] : [{ kind: "text", spans: [{ text: shownText }] }];
}

/**
 * Versions up to 1 January 2027 find web addresses, and voice messages without text, only in the
 * blocks.
 */
function canShowTextOfRow(shownText: string): boolean {
  return shownText !== "" && !/http/i.test(shownText);
}

/**
 * Leaves out what the row of the message holds already. Versions that do not know this show the
 * text of the row as well when there is none here.
 */
export function encodeMessageBody(body: MessageBody, shownText: string): EncodedBlob {
  if (body.text !== shownText) return encodeLosslessBlob(body);
  const { text: _text, blocks, links, ...rest } = body;
  const isPlain = JSON.stringify(blocks) === JSON.stringify(toPlainBlocks(shownText));
  const isInRow = isPlain && canShowTextOfRow(shownText);
  return encodeLosslessBlob({
    ...rest,
    blocks: isInRow ? undefined : blocks,
    links: links?.length === 0 ? undefined : links,
  });
}

/** Reads the body of a stored message, with what was left out because its row holds it. */
export function decodeMessageBody(codec: number, bytes: Uint8Array, shownText: string): unknown {
  const body = decodeLosslessBlob(codec, bytes) as MessageBody;
  if (body.text !== undefined) return body;
  return { text: shownText, blocks: toPlainBlocks(shownText), links: [], ...body };
}
