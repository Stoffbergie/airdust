import { Pencil } from "lucide-react";
import { useState } from "react";

import { hasWrittenAnything, readDraftRecipients } from "../../lib/newMessage/draftRecipients.ts";
import { latestSavedEmail, type SavedEmail } from "../../lib/savedDrafts.ts";

/** Goes on with the message that was left last, where nobody would look for it otherwise. */
export function UnfinishedMessage(props: { readonly onOpen: (draft: SavedEmail) => void }) {
  const [draft] = useState(latestSavedEmail);
  if (draft === undefined || !hasWrittenAnything(draft)) return null;
  const names = readDraftRecipients(draft).map(({ name }) => name);
  const text = draft.subject.trim() || draft.body.trim() || draft.attachments[0]?.name;
  return (
    <div className="shrink-0 px-2.5 pb-2.5">
      <button
        type="button"
        onClick={() => props.onOpen(draft)}
        className="airdust-press flex h-11 w-full cursor-pointer items-center gap-3 rounded-[10px] px-3 text-left text-[14px] font-medium text-ink-secondary hover:bg-soft hover:text-ink"
      >
        <span className="inline-flex w-6 shrink-0 justify-center">
          <Pencil size={15} strokeWidth={1.8} aria-hidden="true" />
        </span>
        <span className="shrink-0">
          {names.length === 0 ? "Finish your message" : `Finish your message to ${names[0] ?? ""}`}
        </span>
        <span className="min-w-0 truncate font-normal text-ink-muted">{text}</span>
      </button>
    </div>
  );
}
