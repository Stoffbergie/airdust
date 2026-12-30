import { useContext, useState } from "react";

import { ChatMessageNotesContext } from "../chatPersonContext.ts";
import { describeFailure, type FailureNotice, showFailureNotice, UNFORESEEN } from "../notices.ts";

export interface PlanFailure {
  readonly notice: FailureNotice;
  readonly retry: () => void;
  readonly shownIn: HTMLElement;
}

/** Says why something failed under the message, or where it is still seen when that is gone. */
export function usePlanFailure() {
  const [failure, setFailure] = useState<PlanFailure>();
  const notes = useContext(ChatMessageNotesContext);
  return {
    failure,
    clear: () => setFailure(undefined),
    fail: (error: unknown, title: string, retry: () => void) => {
      const reportText = `Airdust said “${title}” about an event.`;
      const { text, report } = describeFailure(error, UNFORESEEN, reportText);
      const notice = { text: `${title}. ${text}`, report };
      if (notes?.current) setFailure({ notice, retry, shownIn: notes.current });
      else showFailureNotice(notice);
    },
  };
}
