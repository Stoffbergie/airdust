import { useWhatsAppSetup } from "../accounts/connect/whatsappSetup.ts";
import { WhatsAppSetupSteps } from "../accounts/connect/WhatsAppSetupSteps.tsx";

/** What is still missing for WhatsApp, under its tile. Adds it at once where nothing is. */
export function FirstRunWhatsAppSetup({ onDone }: { readonly onDone: () => void }) {
  const { view, isMissing } = useWhatsAppSetup({ onDone, isAsked: true });
  if (view === undefined || !isMissing) return null;
  return (
    <div className="first-run-pop is-steps airdust-no-drag">
      <WhatsAppSetupSteps view={view} />
    </div>
  );
}
