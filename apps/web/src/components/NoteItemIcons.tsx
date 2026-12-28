import { CHAT_SOURCES } from "@airdust/shared/chatSources";

import { NOTE_ICON_ATTRIBUTE } from "../lib/notes/noteItemLinks.ts";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

const SOURCES = ["mail", ...CHAT_SOURCES, "calendar", "reminders"] as const;

/** The app icons that linked mail, chats and events in the text are drawn with. */
export function NoteItemIcons() {
  return (
    <div aria-hidden className="invisible absolute size-0 overflow-hidden">
      {SOURCES.map((source) => (
        <span key={source} {...{ [NOTE_ICON_ATTRIBUTE]: source }}>
          <SourceBrandIcon kind={source} size={15} />
        </span>
      ))}
    </div>
  );
}
