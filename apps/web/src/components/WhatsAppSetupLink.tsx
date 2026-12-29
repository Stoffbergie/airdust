import type { ReactNode } from "react";

import {
  addWhatsAppShortcut,
  allowWhatsAppWindow,
  maySendTexts,
  useWhatsAppSending,
} from "../lib/whatsappSending.ts";

/** What a message needs from this Mac before it can go out with WhatsApp. */
export interface WhatsAppSetupOffer {
  /** Offers the access that a message needs which is more than a text. */
  readonly windowOffer?: string | undefined;
  /** Whether it needs the shortcut. A file by itself and a reply do not. */
  readonly needsShortcut?: boolean | undefined;
  /** Whether it begins the chat, for which being linked is not enough. */
  readonly isFirst?: boolean | undefined;
}

/** Offers to set up sending with WhatsApp, for as long as that was not done on this Mac. */
export function WhatsAppSetupLink({
  className,
  windowOffer,
  needsShortcut = true,
  isFirst,
  otherwise = null,
}: WhatsAppSetupOffer & {
  readonly className: string;
  /** Shown in its place when there is nothing to set up. */
  readonly otherwise?: ReactNode;
}) {
  const { view, isAdding, hasFailed } = useWhatsAppSending();
  if (view === undefined) return otherwise;
  if (windowOffer !== undefined && !view.mayUseWindow) {
    return (
      <button type="button" onClick={() => void allowWhatsAppWindow()} className={className}>
        {windowOffer}
      </button>
    );
  }
  if (maySendTexts(view, isFirst) || !needsShortcut) return otherwise;
  if (isAdding) return <span className={className}>Choose Add Shortcut</span>;
  return (
    <button type="button" onClick={() => void addWhatsAppShortcut()} className={className}>
      {hasFailed ? "Set-up failed. Try again" : "Set up sending"}
    </button>
  );
}
