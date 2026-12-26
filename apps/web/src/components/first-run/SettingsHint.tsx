import type { CSSProperties } from "react";

import { AirdustMark } from "./AirdustMark.tsx";

function HintSwitch({ state }: { readonly state: string }) {
  return (
    <span className={`settings-hint-switch ${state}`}>
      <i />
    </span>
  );
}

function OtherApp({ width, isOn }: { readonly width: number; readonly isOn: boolean }) {
  return (
    <div>
      <u />
      <u style={{ "--w": `calc(${String(width)} * var(--u))` } as CSSProperties} />
      <HintSwitch state={isOn ? "is-other is-on" : "is-other"} />
    </div>
  );
}

/** A drawing of the list in System Settings, with a pointer that shows which switch to turn on. */
export function SettingsHint({ isOn }: { readonly isOn: boolean }) {
  return (
    <div className={`settings-hint ${isOn ? "" : "is-showing"}`} aria-hidden="true">
      <div className="settings-hint-bar">
        <i />
        <i />
        <i />
        <b>Full Disk Access</b>
      </div>
      <p>Let these apps read data like Mail, Notes and Reminders on this Mac.</p>
      <div className="settings-hint-list">
        <div>
          <AirdustMark side={34} />
          Airdust
          <HintSwitch state={isOn ? "is-on" : "is-ours"} />
        </div>
        <OtherApp width={120} isOn />
        <OtherApp width={88} isOn={false} />
      </div>
      <svg className="settings-hint-cursor" viewBox="0 0 24 24">
        <path
          d="M5 2.5 19 14l-6.3.7L9.4 20.5z"
          fill="black"
          stroke="white"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}
