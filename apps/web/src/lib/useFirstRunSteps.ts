import { useEffect, useEffectEvent, useState } from "react";

import {
  canAskForCalendar,
  canReadMac,
  type FirstRunStep,
  readFirstRunStep,
  saveFirstRunStep,
} from "./firstRun.ts";
import type { SystemPermissionsState } from "./workspaceTypes.ts";

const STEP_BEFORE: Readonly<Partial<Record<FirstRunStep, FirstRunStep>>> = {
  mac: "welcome",
  switch: "mac",
  calendar: "mac",
};

/** Walks through the welcome and passes over what macOS already allows, or no longer asks about. */
export function useFirstRunSteps(source: {
  readonly permissions: SystemPermissionsState;
  readonly recheckPermissions: () => Promise<void>;
  readonly onDone: () => void;
}) {
  const [chosenStep, setChosenStep] = useState(readFirstRunStep);
  const canRead = canReadMac(source.permissions);
  const isPastCalendar =
    chosenStep === "done" || (chosenStep === "calendar" && !canAskForCalendar(source.permissions));

  const checkOnce = useEffectEvent(() => void source.recheckPermissions());
  useEffect(() => checkOnce(), []);
  const leave = useEffectEvent(source.onDone);
  useEffect(() => {
    if (isPastCalendar) leave();
  }, [isPastCalendar]);

  const go = (step: FirstRunStep) => {
    const next = step === "mac" && canRead ? "calendar" : step;
    saveFirstRunStep(next);
    setChosenStep(next);
  };
  const step = chosenStep === "mac" && canRead ? "switch" : chosenStep;
  const stepBefore = STEP_BEFORE[step];
  const previousStep = canRead && stepBefore !== undefined ? "welcome" : stepBefore;
  return {
    /** Nothing while the last step is left. */
    step: isPastCalendar ? undefined : step,
    go,
    canRead,
    goBack: previousStep === undefined ? undefined : () => go(previousStep),
  };
}
