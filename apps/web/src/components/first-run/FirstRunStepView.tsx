import { useState } from "react";

import type { FirstRunStep } from "../../lib/firstRun.ts";
import type { useAirdustWorkspace } from "../../lib/useAirdustWorkspace.ts";
import type { useNotifications } from "../../lib/useNotifications.ts";
import { FirstRunAllClear } from "./FirstRunAllClear.tsx";
import { FirstRunBringing } from "./FirstRunBringing.tsx";
import { FirstRunCalendar } from "./FirstRunCalendar.tsx";
import { FirstRunLook } from "./FirstRunLook.tsx";
import { FirstRunMac } from "./FirstRunMac.tsx";
import { FirstRunNotifications } from "./FirstRunNotifications.tsx";
import { FirstRunSources } from "./FirstRunSources.tsx";
import { FirstRunSwitch } from "./FirstRunSwitch.tsx";
import { FirstRunWelcome } from "./FirstRunWelcome.tsx";
import { FirstRunWhatsApp } from "./FirstRunWhatsApp.tsx";

interface FirstRunStepViewProps {
  readonly ws: ReturnType<typeof useAirdustWorkspace>;
  readonly step: FirstRunStep;
  readonly canRead: boolean;
  readonly notifications: ReturnType<typeof useNotifications>;
  /** Whether this step may not be left right now. */
  readonly isBusy: boolean;
  readonly onBusyChange: (isBusy: boolean) => void;
  readonly onSyncProgress: (percent: number) => void;
  readonly go: (step: FirstRunStep) => void;
  readonly onDone: () => Promise<boolean>;
}

function focusMainButton(step: HTMLElement | null): void {
  step?.querySelector<HTMLElement>("[data-first-run-main]")?.focus();
}

/** What a step of the welcome says and asks. */
export function FirstRunStepView(props: FirstRunStepViewProps) {
  const { ws, step, canRead, notifications, isBusy, onBusyChange, onSyncProgress, go, onDone } =
    props;
  const [didLeaveForSettings, setDidLeaveForSettings] = useState(false);
  return (
    <div key={step} ref={focusMainButton}>
      {step === "welcome" && <FirstRunWelcome onStart={() => go("mac")} />}
      {step === "mac" && (
        <FirstRunMac
          onOpen={(didLeave) => {
            setDidLeaveForSettings(didLeave);
            go("switch");
          }}
          onSkip={() => go("calendar")}
        />
      )}
      {step === "switch" && (
        <FirstRunSwitch
          canRead={canRead}
          initialHasLeft={didLeaveForSettings}
          isRestarting={isBusy}
          onRestartChange={onBusyChange}
          onCheck={ws.recheckPermissions}
          onDone={() => go("calendar")}
          onSkip={() => go("calendar")}
        />
      )}
      {step === "calendar" && (
        <FirstRunCalendar
          nowMs={ws.nowMs}
          onBusyChange={onBusyChange}
          onAsk={() => ws.askForCalendarAccess({ enableOnGrant: true })}
          onContinue={() => go("found")}
        />
      )}
      {step === "found" && <FirstRunSources ws={ws} onContinue={() => go("whatsapp")} />}
      {step === "whatsapp" && <FirstRunWhatsApp ws={ws} onContinue={() => go("notify")} />}
      {step === "notify" && (
        <FirstRunNotifications
          accounts={ws.accounts}
          opensAtLogin={ws.launchAtLogin}
          notifications={notifications}
          onContinue={() => go("look")}
        />
      )}
      {step === "look" && <FirstRunLook ws={ws} onContinue={() => go("sync")} />}
      {step === "sync" && (
        <FirstRunBringing ws={ws} onProgress={onSyncProgress} onDone={() => go("clear")} />
      )}
      {step === "clear" && <FirstRunAllClear ws={ws} onDone={onDone} />}
    </div>
  );
}
