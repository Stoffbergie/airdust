import { WhatsAppSetupLink } from "../../accounts/connect/WhatsAppSetupLink.tsx";
import { canSendTexts, useWhatsAppSending } from "../../whatsapp/whatsappSending.ts";

/** Says why a note stays here, with the way to change that, until sending with WhatsApp is set up. */
export function NoteShareSetup() {
  const { view } = useWhatsAppSending();
  if (view === undefined || canSendTexts(view)) return null;
  return (
    <div className="mx-2.5 mb-2 px-1 text-[12.5px] leading-5 text-ink-secondary">
      <p role="status">Not sent. Set up sending with WhatsApp first.</p>
      <WhatsAppSetupLink className="font-semibold text-ink enabled:cursor-pointer enabled:hover:underline" />
    </div>
  );
}
