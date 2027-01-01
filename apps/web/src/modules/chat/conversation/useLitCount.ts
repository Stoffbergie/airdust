import { useState } from "react";

import type { FocusedChatMessage } from "../../../workspace/workspaceTypes.ts";

/** Counts the messages that were gone to, so going to the same one again lights it up again. */
export function useLitCount(focusedMessage: FocusedChatMessage | null): number {
  const [lit, setLit] = useState({ target: focusedMessage, count: 0 });
  if (lit.target !== focusedMessage) {
    setLit({ target: focusedMessage, count: lit.count + 1 });
  }
  return lit.count;
}
