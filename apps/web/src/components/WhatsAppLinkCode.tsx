import { Check } from "lucide-react";

import type { WhatsAppLinking } from "../lib/useWhatsAppLinking.ts";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

/** What to do on the phone, in the words WhatsApp has there. */
export const WHATSAPP_LINK_STEPS: ReadonlyArray<string> = [
  "Open WhatsApp on your phone",
  "Go to Settings, then Linked devices",
  "Tap Link a device and scan this code",
];

const WORDS = {
  starting: "Getting a code",
  scanned: "Linking",
  linked: "Linked",
  failed: "WhatsApp did not answer",
};

/** The code that links WhatsApp, and in its place how that is going when there is none. */
export function WhatsAppLinkCode({
  linking,
  iconSize,
  onTryAgain,
}: {
  readonly linking: WhatsAppLinking;
  readonly iconSize: number;
  readonly onTryAgain: () => void;
}) {
  if (linking.step === "code") {
    return (
      <div className="whatsapp-code is-code">
        <img src={linking.picture} alt="Code to scan with WhatsApp on your phone" />
      </div>
    );
  }
  return (
    <div className="whatsapp-code">
      <SourceBrandIcon kind="whatsapp" size={iconSize} />
      <p role="status" data-step={linking.step}>
        {linking.step === "linked" && <Check size={18} strokeWidth={2.4} aria-hidden="true" />}
        {WORDS[linking.step]}
      </p>
      {linking.step === "failed" && (
        <button type="button" className="airdust-no-drag" onClick={onTryAgain}>
          Try again
        </button>
      )}
    </div>
  );
}
