import { addWhatsAppShortcut, useWhatsAppSending } from "../lib/whatsappSending.ts";
import { ActionButton } from "./ui/action-button.tsx";
import { SettingGroup, SettingRow } from "./ui/setting-row.tsx";

/** What messages from Airdust need to go out with WhatsApp, and what is ready on this Mac. */
export function WhatsAppSendingRows() {
  const { view, isAdding, hasFailed } = useWhatsAppSending();
  if (view === undefined) return null;
  return (
    <SettingGroup heading="Sending">
      <SettingRow
        name="Messages"
        note={
          hasFailed ? "macOS could not make the shortcut" : "If macOS asks, choose Always Allow"
        }
      >
        {view.hasShortcut && <span className="px-2 text-[13.5px] text-ink-muted">Ready</span>}
        {!view.hasShortcut && isAdding && (
          <span aria-live="polite" className="px-2 text-[13.5px] font-medium text-ink-muted">
            Choose Add Shortcut
          </span>
        )}
        {!view.hasShortcut && !isAdding && (
          <ActionButton
            aria-label="Set up sending messages"
            onClick={() => void addWhatsAppShortcut()}
          >
            {hasFailed ? "Try again" : "Set up"}
          </ActionButton>
        )}
      </SettingRow>
    </SettingGroup>
  );
}
