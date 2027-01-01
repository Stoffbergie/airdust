import { useCallback, useEffect, useRef } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { QuotedMessageView } from "@airdust/contracts";

import { tell } from "../../../window/headerNotices.ts";
import { showFailure } from "../../../window/notices.ts";
import type { FocusedChatMessage } from "../../../workspace/workspaceTypes.ts";
import type { ChatVisit } from "./useChatLoader.ts";

/** How long a second click may take, which selects a word instead. */
const SECOND_CLICK_MS = 300;

interface ReachedMessage {
  readonly state: "found" | "gone" | "further-back";
  readonly threadParentId: string | null;
}

interface QuoteOpening {
  readonly isClick: boolean;
  readonly showMessage: (message: FocusedChatMessage) => void;
}

interface QuotePress {
  readonly visitId: string;
  readonly openedMessage: FocusedChatMessage | null;
  /** Stops waiting for it. */
  readonly end: () => void;
}

async function openQuotedMessage(
  place: { readonly channelId: string; readonly messageId: string },
  { isClick, isWanted, showMessage }: QuoteOpening & { readonly isWanted: () => boolean },
): Promise<void> {
  if (isClick) {
    await new Promise((resolve) => window.setTimeout(resolve, SECOND_CLICK_MS));
    if (!isWanted() || getSelection()?.isCollapsed === false) return;
  }
  try {
    const reached = await callDaemonRpc<ReachedMessage>("chat.reachMessage", place);
    if (!isWanted()) return;
    if (reached.state === "found") {
      showMessage({ messageId: place.messageId, threadParentId: reached.threadParentId });
      return;
    }
    tell(
      reached.state === "gone"
        ? "This message is no longer available."
        : "This message is much further back. Click again to look further.",
    );
  } catch (err) {
    if (isWanted()) showFailure(err, "Could not reach this message");
  }
}

/**
 * Goes to the message a quote repeats, which is downloaded first when it is not here yet. That can
 * take a while, so only the last quote that was pressed counts, and none once the reader went on.
 */
export function useQuotedMessage(visit: Pick<ChatVisit, "id" | "channelId" | "openedMessage">) {
  const { id, channelId, openedMessage } = visit;
  const pressRef = useRef<QuotePress | null>(null);
  const forgetPress = useCallback(() => {
    pressRef.current?.end();
    pressRef.current = null;
  }, []);
  useEffect(() => {
    const press = pressRef.current;
    if (press?.visitId !== id || press.openedMessage !== openedMessage) forgetPress();
  }, [id, openedMessage, forgetPress]);
  const openQuoted = (quoted: QuotedMessageView, opening: QuoteOpening): Promise<void> => {
    if (quoted.messageId === undefined) return Promise.resolve();
    forgetPress();
    const { promise: ended, resolve: end } = Promise.withResolvers<void>();
    const press = { visitId: id, openedMessage, end };
    pressRef.current = press;
    const isWanted = () => pressRef.current === press;
    const place = { channelId: quoted.channelId ?? channelId, messageId: quoted.messageId };
    const opened = openQuotedMessage(place, { ...opening, isWanted });
    return Promise.race([opened, ended]);
  };
  return { openQuoted, forgetPress };
}
