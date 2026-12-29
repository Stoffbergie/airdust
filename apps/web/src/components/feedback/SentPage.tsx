import { type ReactNode, useState } from "react";

import type { FeedbackTrace } from "@airdust/contracts";

import { saveAsDownload } from "../../lib/desktopHost.ts";
import { sendFeedback } from "../../lib/feedback/feedbackActions.ts";
import {
  changeFeedback,
  type FeedbackDraft,
  useFeedback,
} from "../../lib/feedback/feedbackState.ts";
import { describeMac, type TraceLine, writeTraceLines } from "../../lib/feedback/traceWords.ts";
import { ActionButton } from "../ui/action-button.tsx";
import { FeedbackPanel } from "./FeedbackPanel.tsx";

const FIRST_SHOWN = 8;
const COUNT_WORDS = ["No", "One", "Two", "Three", "Four"];

function SentPart(props: {
  readonly title: string;
  readonly note?: string;
  readonly children: ReactNode;
}) {
  return (
    <div>
      <h3 className="flex justify-between text-[13.5px] font-semibold">
        {props.title}
        <span className="text-[12.5px] font-normal text-ink-muted">{props.note}</span>
      </h3>
      <div className="mt-1 text-[13.5px] text-ink-secondary">{props.children}</div>
    </div>
  );
}

function TraceRow({ line }: { readonly line: TraceLine }) {
  return (
    <li className="flex items-baseline gap-3.5 leading-[26px]">
      <time className="w-[58px] flex-none text-[12.5px] text-ink-muted tabular-nums">
        {line.time}
      </time>
      <span className={`min-w-0 flex-1 truncate ${line.hasFailed ? "text-danger" : ""}`}>
        {line.text}
      </span>
      <span
        className={`flex-none text-[12.5px] tabular-nums ${line.hasFailed ? "text-danger" : "text-ink-muted"}`}
      >
        {line.detail}
      </span>
    </li>
  );
}

function describePictures({ pictures }: FeedbackDraft): string {
  const added = pictures.filter(({ origin }) => origin === "added").length;
  const own = added === 1 ? "one you added" : `${String(added)} you added`;
  if (added === pictures.length) return `${own.charAt(0).toUpperCase()}${own.slice(1)}.`;
  const ours = "One of Airdust with names and messages hidden";
  return added === 0 ? `${ours}.` : `${ours}, and ${own}.`;
}

function saveCopy(draft: FeedbackDraft, trace: FeedbackTrace): void {
  const pictures = draft.pictures.map(({ origin, dataUrl }) => ({ origin, dataUrl }));
  const report = { kind: draft.kind, text: draft.text.trim(), pictures, trace };
  const content = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
  saveAsDownload(content, "Airdust feedback.json");
}

/** Everything a report holds, before it is sent. */
export function SentPage({ trace }: { readonly trace: FeedbackTrace }) {
  const { draft, isBusy, picturesToCome } = useFeedback();
  const canSend = draft.text.trim() !== "" && !isBusy && picturesToCome === 0;
  const [showsAll, setShowsAll] = useState(false);
  const lines = writeTraceLines(trace);
  const shown = showsAll ? lines : lines.filter(({ isMinor }) => !isMinor).slice(-FIRST_SHOWN);
  const span = `${lines[0]?.time.slice(0, 5) ?? ""} to ${lines.at(-1)?.time.slice(0, 5) ?? ""}`;
  const count = draft.pictures.length;
  const text = draft.text.trim();
  return (
    <FeedbackPanel
      title="What is sent"
      isWide
      onBack={() => changeFeedback({ page: "write", trace: null })}
      buttons={
        <>
          <ActionButton tone="ghost" onClick={() => saveCopy(draft, trace)}>
            Save a copy
          </ActionButton>
          <ActionButton disabled={!canSend} onClick={() => void sendFeedback()}>
            Send
          </ActionButton>
        </>
      }
    >
      <SentPart title="What you wrote" note={text === "" ? "nothing yet" : "as you wrote it"}>
        <p className="line-clamp-6 whitespace-pre-wrap">{text}</p>
      </SentPart>
      {count > 0 && (
        <SentPart
          title={`${COUNT_WORDS[count] ?? ""} picture${count === 1 ? "" : "s"}`}
          note="as you see them"
        >
          {describePictures(draft)}
        </SentPart>
      )}
      <SentPart title="What Airdust did" note={span}>
        <ol>
          {shown.map((line) => (
            <TraceRow key={line.id} line={line} />
          ))}
        </ol>
        {!showsAll && lines.length > shown.length && (
          <button
            type="button"
            onClick={() => setShowsAll(true)}
            className="mt-1 cursor-pointer text-[13px] font-semibold text-ink hover:underline"
          >
            All {lines.length} lines
          </button>
        )}
      </SentPart>
      <SentPart title="This Mac">
        {describeMac(trace)} Also the size of the window, and how old and how long the newest things
        in your inbox are.
      </SentPart>
      <p className="text-[13px] text-ink-muted">
        Codes such as 4f2a are made up for this report. Names, addresses, messages, subjects and
        file names stay on your Mac.
      </p>
    </FeedbackPanel>
  );
}
