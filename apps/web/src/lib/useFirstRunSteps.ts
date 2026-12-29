import { useEffect, useEffectEvent, useState } from "react";

import {
  canAskForCalendar,
  canReadMac,
  type FirstRunStep,
  readFirstRunStep,
  saveFirstRunStep,
} from "./firstRun.ts";
import type { SystemPermissionsState } from "./workspaceTypes.ts";

/** What macOS leaves to be asked. */
interface Askable {
  readonly canRead: boolean;
  readonly canAskCalendar: boolean;
  readonly canNotify: boolean;
}

function resolveForwardStep(
  requested: FirstRunStep,
  { canRead, canAskCalendar, canNotify }: Askable,
): FirstRunStep {
  if (requested === "mac" && canRead) return canAskCalendar ? "calendar" : "found";
  if (requested === "calendar" && !canAskCalendar) return "found";
  if (requested === "notify" && !canNotify) return "look";
  return requested;
}

const FIXED_BACK_STEPS: Readonly<Partial<Record<FirstRunStep, FirstRunStep>>> = {
  mac: "welcome",
  notify: "found",
};
const STEPS_WITHOUT_BACK: ReadonlySet<FirstRunStep> = new Set(["welcome", "sync", "clear"]);

function resolveBackStep(
  step: FirstRunStep,
  { canRead, canAskCalendar, canNotify }: Askable,
): FirstRunStep | undefined {
  if (STEPS_WITHOUT_BACK.has(step)) return undefined;
  const fixedStep = FIXED_BACK_STEPS[step];
  if (fixedStep !== undefined) return fixedStep;
  if (step === "switch" || step === "calendar") return canRead ? "welcome" : "mac";
  if (step === "look") return canNotify ? "notify" : "found";
  if (canAskCalendar) return "calendar";
  return canRead ? "welcome" : "mac";
}

/** Walks through the welcome and passes over what macOS already allows, or no longer asks about. */
export function useFirstRunSteps(
  source: {
    readonly permissions: SystemPermissionsState;
    readonly recheckPermissions: () => Promise<void>;
  },
  canNotify: boolean,
) {
  const [chosenStep, setChosenStep] = useState(readFirstRunStep);
  const canRead = canReadMac(source.permissions);
  const canAskCalendar = canAskForCalendar(source.permissions);
  const askable = { canRead, canAskCalendar, canNotify };

  const checkOnce = useEffectEvent(() => void source.recheckPermissions());
  useEffect(() => checkOnce(), []);

  const go = (requested: FirstRunStep) => {
    const next = resolveForwardStep(requested, askable);
    saveFirstRunStep(next);
    setChosenStep(next);
  };

  let step = chosenStep;
  if (chosenStep === "mac" && canRead) step = "switch";
  else if (chosenStep === "calendar" && !canAskCalendar) step = "found";
  else if (chosenStep === "notify" && !canNotify) step = "look";

  const previousStep = resolveBackStep(step, askable);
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
