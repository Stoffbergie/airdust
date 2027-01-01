import type { ReactNode } from "react";

import { openDesktopSystemSettings } from "../../../window/desktopHost.ts";
import {
  allowWhatsAppWindow,
  canSendTexts,
  useWhatsAppSending,
} from "../../whatsapp/whatsappSending.ts";

/** What a message needs from this Mac before it can go out with WhatsApp. */
export interface WhatsAppSetupOffer {
  /** Offers the access that a message needs which is more than a text. */
  readonly windowOffer?: string | undefined;
}

const OFFERS = {
  first: "Set up sending",
  refused: "Open Settings",
  failed: "Try again",
};

/** Offers to set up sending with WhatsApp, for as long as that was not done on this Mac. */
export function WhatsAppSetupLink({
  className,
  windowOffer,
  otherwise = null,
}: WhatsAppSetupOffer & {
  readonly className: string;
  /** Shown in its place when there is nothing to set up. */
  readonly otherwise?: ReactNode;
}) {
  const { view, windowProblem } = useWhatsAppSending();
  if (view === undefined) return otherwise;
  const isReady = windowOffer === undefined ? canSendTexts(view) : view.mayUseWindow;
  if (isReady) return otherwise;
  const isRefused = windowOffer === undefined && windowProblem === "refused";
  const label = windowOffer ?? OFFERS[windowProblem ?? "first"];
  const setUp = () =>
    isRefused ? openDesktopSystemSettings("accessibility") : allowWhatsAppWindow();
  return (
    <button type="button" onClick={() => void setUp()} className={className}>
      {label}
    </button>
  );
}
