import { type ReactNode, useEffect, useRef } from "react";

import type { AccountSummary } from "@airdust/contracts";

import { Icon } from "../../ui/icons/icon.tsx";
import { SourceBrandIcon } from "../../ui/icons/source-brand-icon.tsx";
import { openDesktopSystemSettings } from "../../window/desktopHost.ts";
import { describeAppButton, listNotifyingApps } from "../notifications/notifyingApps.ts";
import type { useNotifications } from "../notifications/useNotifications.ts";
import { AirdustMark } from "./AirdustMark.tsx";
import { FirstRunButton } from "./FirstRunButton.tsx";
import { FirstRunCopy } from "./FirstRunCopy.tsx";

interface FirstRunNotificationsProps {
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly opensAtLogin: boolean;
  readonly notifications: ReturnType<typeof useNotifications>;
  readonly onContinue: () => void;
}

function State({ children }: { readonly children: ReactNode }) {
  return (
    <span className="notify-sheet-state">
      <Icon name="check" />
      {children}
    </span>
  );
}

/** Turns on the notifications of Airdust, and then helps to turn off those of the other apps. */
export function FirstRunNotifications(props: FirstRunNotificationsProps) {
  const { accounts, opensAtLogin, onContinue } = props;
  const { view, isOn, isChanging, turn } = props.notifications;
  const isBlocked = view?.access === "denied";
  const isWaiting = view === null || isChanging;
  let main = { label: "Turn on notifications", onClick: () => turn(true) };
  if (isOn) main = { label: "Continue", onClick: onContinue };
  if (isBlocked) {
    main = {
      label: "Open System Settings",
      onClick: () => void openDesktopSystemSettings("notifications"),
    };
  }
  const mainRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const isFocusFree = document.activeElement?.matches("button:enabled") !== true;
    if (!isWaiting && isFocusFree) mainRef.current?.focus();
  }, [isWaiting]);
  const otherApps = listNotifyingApps(accounts, view);
  return (
    <div className="first-run-split">
      <FirstRunCopy
        title="Hear it once."
        subtitle="Let Airdust notify you, then turn the other apps off so nothing rings twice."
      >
        <FirstRunButton buttonRef={mainRef} isMain isDisabled={isWaiting} onClick={main.onClick}>
          {main.label}
        </FirstRunButton>
        {!isOn && (
          <FirstRunButton isQuiet onClick={onContinue}>
            Not now
          </FirstRunButton>
        )}
      </FirstRunCopy>
      <div className="notify-sheet first-run-enter">
        <ul>
          <li>
            <AirdustMark side={34} />
            <span>
              Airdust
              {isOn && !opensAtLogin && (
                <small>After a restart they start once you open Airdust</small>
              )}
            </span>
            {isOn && <State>On</State>}
          </li>
          {otherApps.map(({ id, name, note, isQuiet }) => (
            <li key={id}>
              <SourceBrandIcon kind={id} size={34} />
              <span>
                {name}
                {note !== undefined && <small>{note}</small>}
              </span>
              <button
                type="button"
                className="airdust-no-drag"
                disabled={!isOn && !isQuiet}
                data-quiet={isQuiet}
                aria-label={describeAppButton({ name, isQuiet })}
                onClick={() => void openDesktopSystemSettings(`notifications-${id}`)}
              >
                {isQuiet ? <State>Off</State> : "Turn off"}
              </button>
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
