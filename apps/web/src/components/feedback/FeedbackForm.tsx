import { useEffect, useRef } from "react";

import type { FeedbackKind } from "@airdust/contracts";

import {
  addPictures,
  sendFeedback,
  showTrace,
  showWaiting,
} from "../../lib/feedback/feedbackActions.ts";
import { changeDraft, useFeedback } from "../../lib/feedback/feedbackState.ts";
import { fileDropHandlers } from "../../lib/outgoingFiles.ts";
import { ActionButton } from "../ui/action-button.tsx";
import { SoftChoices } from "../ui/soft-choices.tsx";
import { FeedbackPanel } from "./FeedbackPanel.tsx";
import { FeedbackPictures } from "./FeedbackPictures.tsx";

const KINDS: ReadonlyArray<{ readonly id: FeedbackKind; readonly name: string }> = [
  { id: "problem", name: "Something is wrong" },
  { id: "idea", name: "An idea" },
];
const PLACEHOLDERS: Readonly<Record<FeedbackKind, string>> = {
  problem: "What happened, and what did you expect?",
  idea: "What would make Airdust better for you?",
};
const DROP_HANDLERS = fileDropHandlers(
  (files) => void addPictures(files),
  "Only pictures can go with a report. Add the ones in this folder",
);

/** Where someone writes what is wrong or could be better, with pictures. */
export function FeedbackForm() {
  const { draft, isBusy, picturesToCome, reports } = useFeedback();
  const waiting = reports.find(({ state }) => state === "waiting");
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => fieldRef.current?.focus(), []);
  const hasWindowPicture = draft.pictures.some(({ origin }) => origin === "window");
  const canSend = draft.text.trim() !== "" && !isBusy && picturesToCome === 0;
  return (
    <FeedbackPanel
      title="Feedback"
      dropHandlers={DROP_HANDLERS}
      buttons={
        <ActionButton disabled={!canSend} onClick={() => void sendFeedback()}>
          Send
        </ActionButton>
      }
    >
      <div className="-ml-0.5">
        <SoftChoices
          label="What it is about"
          value={draft.kind}
          options={KINDS}
          onChange={(id) => changeDraft({ kind: id === "idea" ? "idea" : "problem" })}
        />
      </div>
      <textarea
        ref={fieldRef}
        aria-label={PLACEHOLDERS[draft.kind]}
        placeholder={PLACEHOLDERS[draft.kind]}
        value={draft.text}
        maxLength={10_000}
        onChange={(event) => changeDraft({ text: event.target.value })}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || !event.metaKey || !canSend) return;
          event.preventDefault();
          void sendFeedback();
        }}
        className="block field-sizing-content max-h-[240px] min-h-[92px] w-full shrink-0 resize-none rounded-[10px] bg-ink/6 px-[13px] py-[11px] text-[14.5px] leading-[21px] text-ink outline-none placeholder:text-ink-muted"
      />
      <FeedbackPictures />
      {draft.pictures.length > 0 && (
        <p className="text-[13px] text-ink-muted">
          {hasWindowPicture && "Names and messages are hidden in our picture. "}
          Click {hasWindowPicture ? "your own" : "a picture"} to hide parts of it.
        </p>
      )}
      <p className="text-[13px] text-ink-muted">
        Airdust adds its last five minutes, without names or messages.{" "}
        <button
          type="button"
          onClick={() => void showTrace()}
          className="cursor-pointer font-semibold text-ink hover:underline"
        >
          See what is sent
        </button>
      </p>
      {waiting !== undefined && (
        <button
          type="button"
          onClick={() => showWaiting(waiting.id)}
          className="cursor-pointer self-start text-left text-[13px] text-ink-muted hover:text-ink"
        >
          An earlier report still waits to be sent
        </button>
      )}
    </FeedbackPanel>
  );
}
