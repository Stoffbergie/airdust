import { useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { AttachmentView } from "@airdust/contracts";

import { useIsCutOff } from "../../ui/behaviour/useIsCutOff.ts";

const BUTTON_CLASS =
  "cursor-pointer self-start rounded-[4px] text-[13px] leading-5 font-semibold disabled:cursor-default";

/** What was said, of which a long one stops after five lines until all of it is asked for. */
function SaidWords({ text }: { readonly text: string }) {
  const [isWhole, setIsWhole] = useState(false);
  const { textRef, isCutOff } = useIsCutOff<HTMLParagraphElement>(isWhole);
  return (
    <>
      <p
        ref={textRef}
        className={`wrap-anywhere text-ink-secondary select-text ${isWhole ? "" : "line-clamp-5"}`}
      >
        {text}
      </p>
      {(isWhole || isCutOff) && (
        <button
          type="button"
          aria-expanded={isWhole}
          onClick={() => setIsWhole(!isWhole)}
          className={`${BUTTON_CLASS} text-ink`}
        >
          {isWhole ? "Show less" : "Show all"}
        </button>
      )}
    </>
  );
}

type Asking = "not_asked" | "running" | "done" | "failed";

const ASK_LABELS: Record<Asking, string> = {
  not_asked: "Write out",
  running: "Writing out…",
  done: "Writing out…",
  failed: "Could not be written out. Try again",
};

/** The words of a voice message, or a way to ask for those of an old one. */
export function VoiceText(props: { readonly itemId: string; readonly sound: AttachmentView }) {
  const { itemId, sound } = props;
  const [asking, setAsking] = useState<Asking>("not_asked");
  if (sound.voiceText !== undefined && sound.voiceText !== "") {
    return <SaidWords text={sound.voiceText} />;
  }
  if (sound.voiceText === "") {
    if (asking === "not_asked") return null;
    return (
      <span role="status" className="text-[13px] leading-5 text-ink-muted">
        No clear words
      </span>
    );
  }
  if (sound.canWriteOut !== true) return null;
  const ask = () => {
    setAsking("running");
    void callDaemonRpc<{ readonly ok: boolean }>("voiceTexts.write", { itemId, partId: sound.id })
      .then(({ ok }) => setAsking(ok ? "done" : "failed"))
      .catch(() => setAsking("failed"));
  };
  return (
    <button
      type="button"
      aria-live="polite"
      disabled={asking === "running" || asking === "done"}
      onClick={ask}
      className={`${BUTTON_CLASS} text-ink-muted enabled:hover:text-ink`}
    >
      {ASK_LABELS[asking]}
    </button>
  );
}
