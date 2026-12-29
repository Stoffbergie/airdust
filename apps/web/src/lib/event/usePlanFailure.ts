import { toast } from "@ui-sdk/react/toast";
import { useContext, useState } from "react";

import { ChatMessageNotesContext } from "../chatPersonContext.ts";

export interface PlanFailure {
  readonly text: string;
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
    fail: (text: string, retry: () => void) => {
      if (notes?.current) setFailure({ text, retry, shownIn: notes.current });
      else toast.error(text);
    },
  };
}
