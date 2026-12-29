import { Dialog, DialogContent } from "@ui-sdk/react/dialog";
import { ChevronLeft } from "lucide-react";
import { useState } from "react";

import type { DustPlace } from "../../lib/dustBall.ts";
import type { FirstRunStep } from "../../lib/firstRun.ts";
import type { useAirdustWorkspace } from "../../lib/useAirdustWorkspace.ts";
import { useFirstRunSteps } from "../../lib/useFirstRunSteps.ts";
import { useNotifications } from "../../lib/useNotifications.ts";
import { FirstRunAllClear } from "./FirstRunAllClear.tsx";
import { FirstRunBringing } from "./FirstRunBringing.tsx";
import { FirstRunCalendar } from "./FirstRunCalendar.tsx";
import { FirstRunDust } from "./FirstRunDust.tsx";
import { FirstRunLook } from "./FirstRunLook.tsx";
import { FirstRunMac } from "./FirstRunMac.tsx";
import { FirstRunNotifications } from "./FirstRunNotifications.tsx";
import { FirstRunSources } from "./FirstRunSources.tsx";
import { FirstRunSwitch } from "./FirstRunSwitch.tsx";
import { FirstRunWelcome } from "./FirstRunWelcome.tsx";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

const STEP_COUNT = 6;
const SYNC_STARTS_AT = 0.72;

interface StepScene {
  readonly dot: number;
  readonly gathered: number;
  readonly place: DustPlace;
}

const BESIDE: DustPlace = { x: 0.73, y: -8, from: "middle", radius: 410 };

const SCENES: Readonly<Record<FirstRunStep, StepScene>> = {
  welcome: { dot: 0, gathered: 0.4, place: { x: 0.5, y: 314, from: "top", radius: 164 } },
  mac: { dot: 1, gathered: 0.48, place: BESIDE },
  switch: { dot: 1, gathered: 0.52, place: BESIDE },
  calendar: { dot: 2, gathered: 0.6, place: BESIDE },
  found: { dot: 3, gathered: 0.66, place: { x: 0.5, y: 1350, from: "top", radius: 640 } },
  notify: { dot: 4, gathered: 0.69, place: BESIDE },
  look: { dot: 5, gathered: SYNC_STARTS_AT, place: { x: 0.84, y: 0, from: "middle", radius: 410 } },
  sync: { dot: 6, gathered: SYNC_STARTS_AT, place: { x: 0.5, y: 1290, from: "top", radius: 660 } },
  clear: { dot: 0, gathered: 1, place: { x: 0.5, y: 1050, from: "top", radius: 660 } },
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
  const [syncShare, setSyncShare] = useState(0);
  const scene = SCENES[step];
  const gathered =
    step === "sync" ? SYNC_STARTS_AT + (1 - SYNC_STARTS_AT) * syncShare : scene.gathered;
  return (
    <Dialog open>
      <DialogContent className="first-run">
        <FirstRunDust place={scene.place} gathered={gathered} startsLoose={step === "welcome"} />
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
          {step === "sync" && (
            <FirstRunBringing
              ws={ws}
              onProgress={(percent) => setSyncShare(percent / 100)}
              onDone={() => go("clear")}
            />
          )}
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
        {scene.dot > 0 && <StepDots current={scene.dot} />}
      </DialogContent>
    </Dialog>
  );
}
