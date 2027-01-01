import type { DatabaseSync } from "node:sqlite";

import type { AgentDraftDetailView, MailPerson } from "@airdust/contracts";

import { parseJsonSafe, sqlGet } from "../../../store/queryRows.ts";
import { writeMailPerson } from "../../mail/store/ownMail.ts";
import { IS_WRITER_REVOKED } from "../store/drafts/AgentDraftQueries.ts";
import { parseDraftEvent } from "../store/drafts/draftEvent.ts";
import { formatLocalIso } from "./ScopedItem.ts";

function describeDraftState(draft: {
  readonly state: string;
  readonly is_agent_revoked: number;
}): string {
  if (draft.state === "approved") return "approved";
  if (draft.is_agent_revoked === 1) return "cannot be sent, as its connection was revoked";
  return "waits for my approval";
}

function describeAnswered({
  author,
  excerpt,
  isExcerptCut,
  isSenderOnly,
}: NonNullable<AgentDraftDetailView["parentContext"]>): string {
  if (isSenderOnly === true) return `${author} (what they wrote is not downloaded)`;
  return `${author}: ${excerpt}${isExcerptCut === true ? "… (cut short)" : ""}`;
}

/** Reads who a waiting draft is for and all of its text. The inbox has only the start of it. */
export function readDraft(db: DatabaseSync, inboxId: string) {
  const draft = sqlGet<{
    readonly to_json: string;
    readonly cc_json: string;
    readonly body_paragraphs_json: string;
    readonly closing_text: string;
    readonly parent_context_json: string | null;
    readonly event_json: string | null;
    readonly state: string;
    readonly is_agent_revoked: number;
  }>(
    db,
    `SELECT to_json, cc_json, body_paragraphs_json, closing_text, parent_context_json, event_json, state,
            ${IS_WRITER_REVOKED} AS is_agent_revoked
     FROM drafts d WHERE inbox_id = ?`,
    inboxId,
  );
  if (draft === undefined) return {};
  const paragraphs = parseJsonSafe<ReadonlyArray<string>>(draft.body_paragraphs_json, []);
  const answered = parseJsonSafe<AgentDraftDetailView["parentContext"]>(
    draft.parent_context_json,
    undefined,
  );
  const event = parseDraftEvent(draft.event_json);
  return {
    state: describeDraftState(draft),
    ...(event !== undefined && {
      start: formatLocalIso(event.startAt),
      end: formatLocalIso(event.endAt),
      allDay: event.isAllDay,
      place: event.locationName || undefined,
      teams: event.withCall,
    }),
    answers: answered && describeAnswered(answered),
    to: parseJsonSafe<ReadonlyArray<MailPerson>>(draft.to_json, []).map(writeMailPerson),
    cc: parseJsonSafe<ReadonlyArray<MailPerson>>(draft.cc_json, []).map(writeMailPerson),
    text: [...paragraphs, draft.closing_text].filter(Boolean).join("\n\n"),
  };
}
