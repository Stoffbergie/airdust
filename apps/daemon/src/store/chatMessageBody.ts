import type { ChatBodyBlock } from "@airdust/contracts";

import { decodeLosslessBlob } from "./blobCodec.ts";

/** Reads the styled text of a stored chat message, or its preview while there is nothing else. */
export function readBodyBlocks(row: {
  readonly snippet: string;
  readonly rich_codec: number | null;
  readonly rich_ir_blob: Uint8Array | null;
}): ReadonlyArray<ChatBodyBlock> {
  if (row.rich_codec !== null && row.rich_ir_blob !== null) {
    const stored = decodeLosslessBlob(row.rich_codec, row.rich_ir_blob) as {
      readonly blocks?: ReadonlyArray<ChatBodyBlock>;
    };
    if (stored.blocks !== undefined) return stored.blocks;
  }
  return row.snippet.length > 0 ? [{ kind: "text", spans: [{ text: row.snippet }] }] : [];
}
