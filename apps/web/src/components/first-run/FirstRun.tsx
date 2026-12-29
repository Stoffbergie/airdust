import { Dialog, DialogContent } from "@ui-sdk/react/dialog";
import { ChevronLeft } from "lucide-react";
import { useState } from "react";

import type { FirstRunStep } from "../../lib/firstRun.ts";
import type { useAirdustWorkspace } from "../../lib/useAirdustWorkspace.ts";
import { useFirstRunSteps } from "../../lib/useFirstRunSteps.ts";
import { useNotifications } from "../../lib/useNotifications.ts";
import { FirstRunAllClear } from "./FirstRunAllClear.tsx";
import { FirstRunBringing } from "./FirstRunBringing.tsx";
import { FirstRunCalendar } from "./FirstRunCalendar.tsx";
import { FirstRunLook } from "./FirstRunLook.tsx";
import { FirstRunMac } from "./FirstRunMac.tsx";
import { FirstRunNotifications } from "./FirstRunNotifications.tsx";
import { FirstRunSky } from "./FirstRunSky.tsx";
import { FirstRunSources } from "./FirstRunSources.tsx";
import { FirstRunSwitch } from "./FirstRunSwitch.tsx";
import { FirstRunWelcome } from "./FirstRunWelcome.tsx";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

const STEP_COUNT = 6;
const PLACES: Readonly<
  Record<
    FirstRunStep,
    { readonly dot: number; readonly lift: number | undefined; readonly isMorning?: boolean }
  >
> = {
  welcome: { dot: 0, lift: undefined },
  mac: { dot: 1, lift: 0 },
  switch: { dot: 1, lift: 0.06 },
  calendar: { dot: 2, lift: 0.18 },
  found: { dot: 3, lift: 0.34 },
  notify: { dot: 4, lift: 0.42 },
  look: { dot: 5, lift: 0.52 },
  sync: { dot: 6, lift: 0.7 },
  clear: { dot: 0, lift: 1, isMorning: true },
};

interface FirstRunProps {
  readonly ws: Workspace;
  /** Completes onboarding once the person opens their inbox. */
  readonly onDone: () => Promise<boolean>;
}

function StepDots({ current }: { readonly current: number }) {
  const label = `Step ${String(current)} of ${String(STEP_COUNT)}`;
  return (
    <div
      className="first-run-steps"
      role="progressbar"
      aria-label="Setup progress"
      aria-valuemin={1}
      aria-valuemax={STEP_COUNT}
      aria-valuenow={current}
      aria-valuetext={label}
    >
      {Array.from({ length: STEP_COUNT }, (_, index) => (
        <span key={index} className={index + 1 === current ? "is-current" : ""} />
      ))}
    </div>
  );
}

function focusMainButton(step: HTMLElement | null): void {
  step?.querySelector<HTMLElement>("[data-first-run-main]")?.focus();
}

/** Welcomes somebody to Airdust on a new Mac, over the whole window. */
export function FirstRun({ ws, onDone }: FirstRunProps) {
  const notifications = useNotifications();
  const { step, go, goBack, canRead } = useFirstRunSteps(
    ws,
    notifications.view?.access !== "unavailable",
  );
  const [didLeaveForSettings, setDidLeaveForSettings] = useState(false);
  const [isRestarting, setIsRestarting] = useState(false);
  const [isCalendarBusy, setIsCalendarBusy] = useState(false);
  const place = PLACES[step];
  return (
    <Dialog open>
      <DialogContent className="first-run">
        <FirstRunSky lift={place.lift} isMorning={place.isMorning} />
        <div className="airdust-drag-region absolute inset-x-0 top-0 h-[52px]" />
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
              isRestarting={isRestarting}
              onRestartChange={setIsRestarting}
              onCheck={ws.recheckPermissions}
              onDone={() => go("calendar")}
              onSkip={() => go("calendar")}
            />
          )}
          {step === "calendar" && (
            <FirstRunCalendar
              nowMs={ws.nowMs}
              onBusyChange={setIsCalendarBusy}
              onAsk={() => ws.askForCalendarAccess({ enableOnGrant: true })}
              onContinue={() => go("found")}
            />
          )}
          {step === "found" && <FirstRunSources ws={ws} onContinue={() => go("notify")} />}
          {step === "notify" && (
            <FirstRunNotifications
              accounts={ws.accounts}
              opensAtLogin={ws.launchAtLogin}
              notifications={notifications}
              onContinue={() => go("look")}
            />
          )}
          {step === "look" && <FirstRunLook ws={ws} onContinue={() => go("sync")} />}
          {step === "sync" && <FirstRunBringing ws={ws} onDone={() => go("clear")} />}
          {step === "clear" && <FirstRunAllClear ws={ws} onDone={onDone} />}
        </div>
        {goBack !== undefined && (
          <button
            type="button"
            disabled={isRestarting || isCalendarBusy}
            onClick={goBack}
            className="first-run-back airdust-no-drag"
          >
            <ChevronLeft size={18} aria-hidden="true" />
            Back
          </button>
        )}
        {place.dot > 0 && <StepDots current={place.dot} />}
      </DialogContent>
    </Dialog>
  );
}
