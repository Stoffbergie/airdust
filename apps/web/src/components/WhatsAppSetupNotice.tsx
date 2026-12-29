import { type ReactNode, useState } from "react";

import type { WrittenText } from "@airdust/contracts";

import { openDesktopSystemSettings } from "../lib/desktopHost.ts";
import { hasWords } from "../lib/draftText.ts";
import {
  findMissingWhatsAppSetup,
  isWhatsApp,
  lookAtWhatsAppSetup,
  useWhatsAppSending,
  type WhatsAppMessageParts,
} from "../lib/whatsappSending.ts";
import type { WhatsAppSetupOffer } from "./WhatsAppSetupLink.tsx";

const NOTICE = "px-4 pt-2.5 text-[12.5px] text-ink-secondary";
const STOP_NOTES = {
  words: "Not sent. Write something to go with your reply.",
  shortcut: "Not sent. Set up sending with WhatsApp first.",
  window: "Not sent. Allow it for WhatsApp first.",
  look: "Not sent. Airdust is still checking WhatsApp. Try again in a moment.",
};

interface CheckedMessage {
  readonly accountId: string | undefined;
  readonly allowSend: boolean;
  readonly parts: WhatsAppMessageParts;
}

/** What keeps a message in its box. A reply needs words also while sending is off. */
function findStop({
  accountId,
  allowSend,
  parts,
}: CheckedMessage): keyof typeof STOP_NOTES | undefined {
  if (parts.isAnswer && !parts.hasText) return "words";
  return allowSend ? findMissingWhatsAppSetup(accountId, parts) : undefined;
}

/** What came of asking for the window of WhatsApp, for a file, a reply or a reaction. */
function WindowProblem({ isRefused }: { readonly isRefused: boolean }) {
  if (!isRefused) {
    return (
      <p role="status" className={NOTICE}>
        macOS could not be asked for access. Try again.
      </p>
    );
  }
  return (
    <p role="status" className={NOTICE}>
      Turn on Airdust under Accessibility, then try again.{" "}
      <button
        type="button"
        onClick={() => void openDesktopSystemSettings("accessibility")}
        className="cursor-pointer font-semibold hover:text-ink"
      >
        Open Settings
      </button>
    </p>
  );
}

function WhatsAppSetupNotice(props: CheckedMessage & { readonly isStopped: boolean }) {
  const { view, windowProblem } = useWhatsAppSending();
  const stop = props.isStopped ? findStop(props) : undefined;
  const isWindowNeeded = view?.mayUseWindow !== true;
  const isAboutWindow = isWindowNeeded && (stop === undefined || stop === "window");
  if (isAboutWindow && windowProblem !== undefined) {
    return <WindowProblem isRefused={windowProblem === "refused"} />;
  }
  if (stop === undefined) return null;
  return (
    <p role="status" className={NOTICE}>
      {STOP_NOTES[stop]}
    </p>
  );
}

function describeWindowOffer({ hasFiles, isAnswer }: WhatsAppMessageParts): string | undefined {
  if (hasFiles) return "Allow sending files";
  return isAnswer ? "Allow replies" : undefined;
}

function toSetupOffer(parts: WhatsAppMessageParts): WhatsAppSetupOffer {
  const isFileOnly = parts.hasFiles && !parts.hasText;
  return {
    windowOffer: describeWindowOffer(parts),
    needsShortcut: !parts.isAnswer && !isFileOnly,
    isFirst: parts.isFirst,
  };
}

/** Keeps a message in its box, and says why above it, until sending it with WhatsApp is set up. */
export function useWhatsAppSetupStop(box: {
  readonly messageKey: string;
  readonly accountId: string | undefined;
  readonly allowSend: boolean;
  readonly written: WrittenText;
  readonly files?: { readonly attached: ReadonlyArray<unknown> } | undefined;
  readonly isAnswer?: boolean | undefined;
  readonly isFirst?: boolean | undefined;
}): {
  readonly stopsSend: () => boolean;
  readonly notice: ReactNode;
  readonly offer: WhatsAppSetupOffer;
} {
  const [stoppedKey, setStoppedKey] = useState<string>();
  const { accountId, allowSend, messageKey } = box;
  const parts = {
    hasText: hasWords(box.written),
    hasFiles: box.files !== undefined && box.files.attached.length > 0,
    isAnswer: box.isAnswer === true,
    isFirst: box.isFirst === true,
  };
  if (stoppedKey !== undefined && !parts.hasText && !parts.hasFiles) setStoppedKey(undefined);
  return {
    stopsSend: () => {
      if (findStop({ accountId, allowSend, parts }) === undefined) return false;
      setStoppedKey(messageKey);
      void lookAtWhatsAppSetup();
      return true;
    },
    notice: isWhatsApp(accountId) && (
      <WhatsAppSetupNotice
        accountId={accountId}
        allowSend={allowSend}
        parts={parts}
        isStopped={stoppedKey === messageKey}
      />
    ),
    offer: toSetupOffer(parts),
  };
}
