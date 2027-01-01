import { useContext, useState } from "react";

import {
  describeFailure,
  type FailureNotice,
  showFailureNotice,
  UNFORESEEN,
} from "../../../window/notices.ts";
import { ChatMessageNotesContext } from "../../chat/people/chatPersonContext.ts";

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
