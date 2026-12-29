import { useMemo, useState } from "react";

import { tidyMessage } from "@airdust/shared/tidyMessage";
import { removeTracking } from "@airdust/shared/webAddressNames";

import type { ChatEntry } from "./workspaceTypes.ts";

/** A message without the marks that were pasted into it, and the way to see it as it was sent. */
export function useTidyMessage(msg: ChatEntry) {
  const [isAsSent, setIsAsSent] = useState(false);
  const blocks = useMemo(() => tidyMessage(msg.blocks), [msg.blocks]);
  if (blocks === msg.blocks) return { shown: msg, wording: undefined };
  const links = msg.links.map((link) => ({ ...link, url: removeTracking(link.url) }));
  const shown = isAsSent ? msg : { ...msg, blocks, links };
  return { shown, wording: { isAsSent, onToggle: () => setIsAsSent(!isAsSent) } };
}
