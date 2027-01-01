import { ActionButton } from "../../ui/controls/action-button.tsx";
import { SettingGroup, SettingRow } from "../../ui/setting-row.tsx";
import { openDesktopSystemSettings } from "../../window/desktopHost.ts";
import { ShowAppInDockRow } from "../accounts/ShowAppInDockRow.tsx";
import {
  addWhatsAppShortcut,
  allowWhatsAppWindow,
  showWhatsAppInDock,
  useWhatsAppSending,
} from "./whatsappSending.ts";

const WINDOW_NOTES = {
  refused: "Turn on Airdust under Accessibility",
  failed: "macOS could not be asked for access",
};

function WindowRow() {
  const { view, windowProblem } = useWhatsAppSending();
  if (view === undefined) return null;
  const name = "Messages, files and reactions";
  if (view.mayUseWindow) {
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

/** A shortcut that also sends when the window of WhatsApp cannot be used, for those who want it. */
function ShortcutRow() {
  const { view, isAdding, hasFailed } = useWhatsAppSending();
  if (view === undefined) return null;
  return (
    <SettingRow
      name="Backup for texts"
      note={
        hasFailed
          ? "macOS could not make the shortcut"
          : "Sends them while you use WhatsApp or the Mac is locked"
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
          tone="soft"
          aria-label="Set up a backup for texts"
          onClick={() => void addWhatsAppShortcut()}
        >
          {hasFailed ? "Try again" : "Add shortcut"}
        </ActionButton>
      )}
    </SettingRow>
  );
}

/** What messages from Airdust need to go out with WhatsApp, and what is ready on this Mac. */
export function WhatsAppSendingRows() {
  const { view, look } = useWhatsAppSending({ isChecking: true });
  if (view === undefined) return null;
  return (
    <>
      <SettingGroup heading="Sending">
        <WindowRow />
        <ShortcutRow />
      </SettingGroup>
      <ShowAppInDockRow
        appName="WhatsApp"
        state={view.app}
        revision={look}
        hiddenDetail="When off, it gets your messages out of sight"
        closedDetail="New messages come in once WhatsApp runs again"
        onToggle={showWhatsAppInDock}
      />
    </>
  );
}
