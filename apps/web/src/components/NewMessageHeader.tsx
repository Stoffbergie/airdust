import { Trash2, X } from "lucide-react";
import type { RefObject } from "react";

import { ActionButton } from "./ui/action-button.tsx";
import { IconButton } from "./ui/icon-button.tsx";
import { PaneTitleInput } from "./ui/pane-dialog.tsx";

/** What the new message is about, with the ways to throw it away and to close it. */
export function NewMessageHeader(props: {
  readonly subject: string;
  readonly subjectRef: RefObject<HTMLInputElement | null>;
  readonly onChangeSubject: (subject: string) => void;
  /** Called when the subject is done and the people are next. */
  readonly onFinishSubject: () => void;
  readonly onDiscard: () => void;
  readonly onClose: () => void;
  readonly onStartAnother: (() => void) | undefined;
}) {
  return (
    <header className="flex shrink-0 items-center gap-1 pt-[22px] pr-[18px] pb-3 pl-[26px]">
      <div className="mr-3 min-w-0 flex-1">
        <PaneTitleInput
          ref={props.subjectRef}
          type="text"
          aria-label="Subject"
          placeholder="What’s it about?"
          value={props.subject}
          onChange={(event) => props.onChangeSubject(event.target.value)}
          onKeyDown={(event) => {
            const isPlain = !event.metaKey && !event.ctrlKey && !event.nativeEvent.isComposing;
            if (event.key !== "Enter" || !isPlain) return;
            event.preventDefault();
            props.onFinishSubject();
          }}
        />
      </div>
      {props.onStartAnother !== undefined && (
        <ActionButton tone="ghost" size="sm" onClick={props.onStartAnother}>
          Start another
        </ActionButton>
      )}
      <IconButton label="Discard" onClick={props.onDiscard}>
        <Trash2 size={16} strokeWidth={1.7} aria-hidden="true" />
      </IconButton>
      <IconButton label="Close" onClick={props.onClose}>
        <X size={16} strokeWidth={1.7} aria-hidden="true" />
      </IconButton>
    </header>
  );
}
