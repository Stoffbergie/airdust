import { useEffect, useState } from "react";

import { linkWhatsApp, openDesktopSystemSettings, readWhatsAppLink } from "../lib/desktopHost.ts";
import {
  addWhatsAppShortcut,
  allowWhatsAppWindow,
  lookAtWhatsAppSetup,
  useWhatsAppSending,
} from "../lib/whatsappSending.ts";
import { ActionButton } from "./ui/action-button.tsx";
import { SettingGroup, SettingRow } from "./ui/setting-row.tsx";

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

/** Links WhatsApp to this app, so that files, replies and reactions never open the WhatsApp app. */
function LinkRow() {
  const [isLinked, setIsLinked] = useState<boolean>();
  useEffect(() => void readWhatsAppLink().then(setIsLinked), []);
  if (isLinked === undefined) return null;
  const link = async () => {
    setIsLinked(await linkWhatsApp());
    await lookAtWhatsAppSetup();
  };
  return (
    <SettingRow
      name="Work without opening WhatsApp"
      note={
        isLinked
          ? "Remove it under Linked devices on your phone"
          : "Scan a code once with your phone"
      }
    >
      {isLinked ? (
        <span className="px-2 text-[13.5px] text-ink-muted">Linked</span>
      ) : (
        <ActionButton aria-label="Link WhatsApp" onClick={() => void link()}>
          Link
        </ActionButton>
      )}
    </SettingRow>
  );
}

/** What messages from Airdust need to go out with WhatsApp, and what is ready on this Mac. */
export function WhatsAppSendingRows() {
  const { view, isAdding, hasFailed } = useWhatsAppSending({ isChecking: true });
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
      <LinkRow />
      <WindowRow />
    </SettingGroup>
  );
}
