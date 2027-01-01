import type { RefObject } from "react";

import { restoreChatText } from "../drafts/restoreDraft.ts";
import { readReply } from "../drafts/savedDrafts.ts";

/** Puts words in a message box, in front of what is there, and moves the cursor to it. */
export function writeInBox(
  boxKey: string,
  boxRef: RefObject<HTMLDivElement | null>,
  text: string,
): void {
  restoreChatText(boxKey, { text, answered: readReply(boxKey).answered });
  boxRef.current?.focus();
}
