import { useEffect, useEffectEvent, useState } from "react";

import {
  canAskForCalendar,
  canReadMac,
  type FirstRunStep,
  readFirstRunStep,
  saveFirstRunStep,
} from "./firstRun.ts";
import type { SystemPermissionsState } from "./workspaceTypes.ts";

function resolveForwardStep(
  requested: FirstRunStep,
  canRead: boolean,
  canAskCalendar: boolean,
): FirstRunStep {
  if (requested === "mac" && canRead) return canAskCalendar ? "calendar" : "found";
  if (requested === "calendar" && !canAskCalendar) return "found";
  return requested;
}

function resolveBackStep(
  step: FirstRunStep,
  canRead: boolean,
  canAskCalendar: boolean,
): FirstRunStep | undefined {
  if (step === "welcome" || step === "sync" || step === "clear") return undefined;
  if (step === "mac") return "welcome";
  if (step === "switch" || step === "calendar") return canRead ? "welcome" : "mac";
  if (step === "look") return "found";
  if (canAskCalendar) return "calendar";
  return canRead ? "welcome" : "mac";
}

/** Walks through the welcome and passes over what macOS already allows, or no longer asks about. */
export function useFirstRunSteps(source: {
  readonly permissions: SystemPermissionsState;
  readonly recheckPermissions: () => Promise<void>;
}) {
  const [chosenStep, setChosenStep] = useState(readFirstRunStep);
  const canRead = canReadMac(source.permissions);
  const canAskCalendar = canAskForCalendar(source.permissions);

  const checkOnce = useEffectEvent(() => void source.recheckPermissions());
  useEffect(() => checkOnce(), []);

  const go = (requested: FirstRunStep) => {
    const next = resolveForwardStep(requested, canRead, canAskCalendar);
    saveFirstRunStep(next);
    setChosenStep(next);
  };

  let step = chosenStep;
  if (chosenStep === "mac" && canRead) step = "switch";
  else if (chosenStep === "calendar" && !canAskCalendar) step = "found";

  const previousStep = resolveBackStep(step, canRead, canAskCalendar);
  return {
    step,
    go,
    canRead,
    goBack:
      previousStep === undefined
        ? undefined
        : () => {
            saveFirstRunStep(previousStep);
            setChosenStep(previousStep);
          },
  };
}
