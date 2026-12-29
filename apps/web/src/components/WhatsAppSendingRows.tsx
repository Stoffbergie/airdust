import { useState } from "react";

import { canLinkWhatsApp, openDesktopSystemSettings } from "../lib/desktopHost.ts";
import { useWhatsAppLinking } from "../lib/useWhatsAppLinking.ts";
import {
  addWhatsAppShortcut,
  allowWhatsAppWindow,
  useWhatsAppSending,
} from "../lib/whatsappSending.ts";
import { ActionButton } from "./ui/action-button.tsx";
import { SettingGroup, SettingRow } from "./ui/setting-row.tsx";
import { WHATSAPP_LINK_STEPS, WhatsAppLinkCode } from "./WhatsAppLinkCode.tsx";

const WINDOW_NOTES = {
  refused: "Turn on Airdust under Accessibility",
  failed: "macOS could not be asked for access",
};

function WindowRow() {
  const { view, windowProblem } = useWhatsAppSending();
  if (view === undefined) return null;
  const name =
    view.mayUseWindow && !view.hasWindowAccess
      ? "Files to somebody new"
      : "Files, replies and reactions";
  if (view.hasWindowAccess) {
    return (
      <SettingRow name={name}>
        <span className="px-2 text-[13.5px] text-ink-muted">Ready</span>
      </SettingRow>
    );
  }
  const note =
    windowProblem === undefined ? "Needs Accessibility access" : WINDOW_NOTES[windowProblem];
  return (
    <SettingRow name={name} note={note}>
      {windowProblem === "refused" ? (
        <ActionButton onClick={() => void openDesktopSystemSettings("accessibility")}>
          Open Settings
        </ActionButton>
      ) : (
        <ActionButton
          aria-label={`Allow ${name.toLowerCase()}`}
          onClick={() => void allowWhatsAppWindow()}
        >
          {windowProblem === undefined ? "Allow" : "Try again"}
        </ActionButton>
      )}
    </SettingRow>
  );
}

function LinkCode() {
  const { linking, tryAgain } = useWhatsAppLinking();
  return (
    <div className="flex items-center gap-7 pt-1 pb-5">
      <WhatsAppLinkCode linking={linking} iconSize={48} onTryAgain={tryAgain} />
      <ol className="list-inside list-decimal space-y-1.5 text-[13.5px] leading-5 text-ink-secondary">
        {WHATSAPP_LINK_STEPS.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
    </div>
  );
}

/** Links WhatsApp to this app, so that files, replies and reactions never open the WhatsApp app. */
function LinkRow({ isLinked }: { readonly isLinked: boolean }) {
  const [isOpen, setIsOpen] = useState(false);
  if (isLinked && isOpen) setIsOpen(false);
  if (!canLinkWhatsApp()) return null;
  if (isLinked) {
    return (
      <SettingRow
        name="Work without opening WhatsApp"
        note="Remove it under Linked devices on your phone"
      >
        <span className="px-2 text-[13.5px] text-ink-muted">Linked</span>
      </SettingRow>
    );
  }
  return (
    <>
      <SettingRow name="Work without opening WhatsApp" note="Scan a code once with your phone">
        <ActionButton
          aria-label={isOpen ? "Stop linking WhatsApp" : "Link WhatsApp"}
          aria-expanded={isOpen}
          onClick={() => setIsOpen(!isOpen)}
        >
          {isOpen ? "Cancel" : "Link"}
        </ActionButton>
      </SettingRow>
      {isOpen && <LinkCode />}
    </>
  );
}

/** What messages from Airdust need to go out with WhatsApp, and what is ready on this Mac. */
export function WhatsAppSendingRows() {
  const { view, isAdding, hasFailed } = useWhatsAppSending({ isChecking: true });
  if (view === undefined) return null;
  return (
    <SettingGroup heading="Sending">
      <SettingRow
        name={view.isLinked ? "Messages to somebody new" : "Messages"}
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
      <LinkRow isLinked={view.isLinked} />
      <WindowRow />
    </SettingGroup>
  );
}
