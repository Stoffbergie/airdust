import { Check } from "lucide-react";
import type { ReactNode } from "react";

import type { AccountSummary } from "@airdust/contracts";

import { openDesktopSystemSettings } from "../../lib/desktopHost.ts";
import { listNotifyingApps } from "../../lib/notifyingApps.ts";
import type { useNotifications } from "../../lib/useNotifications.ts";
import { SourceBrandIcon } from "../ui/source-brand-icon.tsx";
import { AirdustMark } from "./AirdustMark.tsx";
import { FirstRunCopy } from "./FirstRunCopy.tsx";
import { SkyButton } from "./SkyButton.tsx";

interface FirstRunNotificationsProps {
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly notifications: ReturnType<typeof useNotifications>;
  readonly onContinue: () => void;
}

function State({ children }: { readonly children: ReactNode }) {
  return (
    <span className="notify-sheet-state">
      <Check size={16} strokeWidth={2.4} aria-hidden="true" />
      {children}
    </span>
  );
}

/** Turns on the notifications of Airdust, and then helps to turn off those of the other apps. */
export function FirstRunNotifications(props: FirstRunNotificationsProps) {
  const { accounts, onContinue } = props;
  const { view, isOn, isChanging, turn } = props.notifications;
  const isBlocked = view?.access === "denied";
  const otherApps = listNotifyingApps(accounts, view);
  return (
    <div className="first-run-split">
      <FirstRunCopy
        title="Hear it once."
        subtitle="Let Airdust notify you, then turn the other apps off so nothing rings twice."
      >
        {isOn && (
          <SkyButton isMain onClick={onContinue}>
            Continue
          </SkyButton>
        )}
        {isBlocked && (
          <SkyButton isMain onClick={() => void openDesktopSystemSettings("notifications")}>
            Open System Settings
          </SkyButton>
        )}
        {!isOn && !isBlocked && (
          <SkyButton isMain isDisabled={view === null || isChanging} onClick={() => turn(true)}>
            Turn on notifications
          </SkyButton>
        )}
        {!isOn && (
          <SkyButton isQuiet onClick={onContinue}>
            Not now
          </SkyButton>
        )}
      </FirstRunCopy>
      <div className="notify-sheet first-run-enter">
        <ul>
          <li>
            <AirdustMark side={34} />
            Airdust
            {isOn && <State>On</State>}
          </li>
          {otherApps.map(({ id, name, note, isQuiet }) => (
            <li key={id}>
              <SourceBrandIcon kind={id} size={34} />
              <span>
                {name}
                {note !== undefined && <small>{note}</small>}
              </span>
              {isQuiet ? (
                <State>Off</State>
              ) : (
                <button
                  type="button"
                  className="airdust-no-drag"
                  disabled={!isOn}
                  aria-label={`Turn off the notifications of ${name} in System Settings`}
                  onClick={() => void openDesktopSystemSettings(`notifications-${id}`)}
                >
                  Turn off
                </button>
              )}
            </li>
          ))}
        </ul>
        {otherApps.length > 0 && (
          <p>“Turn off” opens System Settings. Switch off “Allow notifications” there.</p>
        )}
      </div>
    </div>
  );
}
