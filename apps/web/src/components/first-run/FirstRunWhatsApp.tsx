import { useEffect, useEffectEvent, useRef } from "react";

import { isPlaceholderAccount } from "@airdust/shared/accountKey";

import type { useAirdustWorkspace } from "../../lib/useAirdustWorkspace.ts";
import { useChatSignIn } from "../../lib/useChatSignIn.ts";
import { useWhatsAppLinking } from "../../lib/useWhatsAppLinking.ts";
import { WHATSAPP_LINK_STEPS, WhatsAppLinkCode } from "../WhatsAppLinkCode.tsx";
import { FirstRunButton } from "./FirstRunButton.tsx";
import { FirstRunCopy } from "./FirstRunCopy.tsx";

interface FirstRunWhatsAppProps {
  readonly ws: ReturnType<typeof useAirdustWorkspace>;
  readonly onContinue: () => void;
}

/** Links WhatsApp with a code for the phone, which anybody can leave for later. */
export function FirstRunWhatsApp({ ws, onContinue }: FirstRunWhatsAppProps) {
  const { signIn } = useChatSignIn(ws, "whatsapp");
  const { linking, tryAgain } = useWhatsAppLinking();
  const isLinked = linking.step === "linked";
  const isScanned = isLinked || linking.step === "scanned";
  const mainRef = useRef<HTMLButtonElement>(null);
  const addAccount = useEffectEvent(() => {
    const isAdded = ws.accounts.some(
      ({ id, source }) => source === "whatsapp" && !isPlaceholderAccount(id),
    );
    if (!isAdded) signIn();
  });
  useEffect(() => {
    if (isScanned) addAccount();
  }, [isScanned]);
  useEffect(() => {
    if (isLinked) mainRef.current?.focus();
  }, [isLinked]);
  return (
    <div className="first-run-split">
      {isLinked ? (
        <FirstRunCopy
          title="WhatsApp is in."
          subtitle="Messages, reactions and files now go out from here, and WhatsApp stays out of the way."
        >
          <FirstRunButton buttonRef={mainRef} isMain onClick={onContinue}>
            Continue
          </FirstRunButton>
        </FirstRunCopy>
      ) : (
        <FirstRunCopy
          title="WhatsApp, from here."
          subtitle="Link it once, and messages, reactions and files go out without WhatsApp showing up."
          steps={WHATSAPP_LINK_STEPS}
        >
          <FirstRunButton isQuiet onClick={onContinue}>
            Not now
          </FirstRunButton>
        </FirstRunCopy>
      )}
      <div className="first-run-code first-run-enter">
        <WhatsAppLinkCode linking={linking} iconSize={84} onTryAgain={tryAgain} />
      </div>
    </div>
  );
}
