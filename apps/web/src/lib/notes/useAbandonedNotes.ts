import { useEffect } from "react";

import { takeAbandonedNotes } from "./noteJournal.ts";
import { saveAbandonedNote } from "./noteSaver.ts";

const RETRY_AFTER_MS = 5000;

function watchAbandonedNotes(): () => void {
  let retryTimer = 0;
  let isStopped = false;
  const take = () => {
    window.clearTimeout(retryTimer);
    retryTimer = 0;
    void takeAbandonedNotes(saveAbandonedNote).catch(() => {
      if (isStopped || retryTimer !== 0) return;
      retryTimer = window.setTimeout(take, RETRY_AFTER_MS);
    });
  };
  take();
  window.addEventListener("storage", take);
  return () => {
    isStopped = true;
    window.clearTimeout(retryTimer);
    window.removeEventListener("storage", take);
  };
}

/** Saves text that windows left behind when they crashed or closed before it was saved. */
export function useAbandonedNotes(isConnected: boolean): void {
  useEffect(() => (isConnected ? watchAbandonedNotes() : undefined), [isConnected]);
}
