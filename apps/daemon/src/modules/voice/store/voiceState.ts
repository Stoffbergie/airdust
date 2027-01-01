// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type { AttachmentView } from "@airdust/contracts";

import { sqlGet } from "../../../store/queryRows.ts";
import { IS_VOICE_MESSAGE_SQL } from "../../chat/messages/chatFileNames.ts";
import { readVoiceTextChoice } from "./voiceTextChoice.ts";

/** One that is still not written out after this can be asked for, as writing it failed. */
const WRITTEN_WITHIN_MS = 30 * 60_000;

/** What is said in a sound, or whether it is an older voice message to write out when asked. */
export function readVoiceState(
  db: DatabaseSync,
  fileId: string,
): Pick<AttachmentView, "voiceText" | "canWriteOut"> {
  const row = sqlGet<{
    readonly text: string | null;
    readonly created_at: number;
    readonly is_whole_voice: number;
  }>(
    db,
    `SELECT v.text, a.created_at, a.is_downloaded = 1 AND ${IS_VOICE_MESSAGE_SQL} AS is_whole_voice
     FROM attachments a LEFT JOIN voice_texts v ON v.file_id = a.id WHERE a.id = ?`,
    fileId,
  );
  if (row === undefined) return {};
  if (row.text !== null) return { voiceText: row.text };
  const choice = readVoiceTextChoice(db);
  const leftSince = Math.max(choice?.fromMs ?? 0, Date.now() - WRITTEN_WITHIN_MS);
  const isOlder = choice?.isOn === true && row.created_at <= leftSince;
  return row.is_whole_voice === 1 && isOlder ? { canWriteOut: true } : {};
}
