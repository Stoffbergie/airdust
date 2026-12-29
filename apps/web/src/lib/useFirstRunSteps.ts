import { useEffect, useEffectEvent, useState } from "react";

import { canLinkWhatsApp } from "./desktopHost.ts";
import {
  canAskForCalendar,
  canReadMac,
  type FirstRunStep,
  readFirstRunStep,
  saveFirstRunStep,
} from "./firstRun.ts";
import type { AccountSummary, SystemPermissionsState } from "./workspaceTypes.ts";

/** What is left to be asked on this Mac. */
interface Askable {
  readonly canRead: boolean;
  readonly canAskCalendar: boolean;
  readonly canLinkWhatsApp: boolean;
  readonly canNotify: boolean;
}

/** The steps after Airdust may read this Mac. What does not have to be asked is passed over. */
const LATER_STEPS: ReadonlyArray<FirstRunStep> = [
  "calendar",
  "found",
  "whatsapp",
  "notify",
  "look",
];

function hasToShow(step: FirstRunStep, askable: Askable): boolean {
  if (step === "calendar") return askable.canAskCalendar;
  if (step === "whatsapp") return askable.canLinkWhatsApp;
  if (step === "notify") return askable.canNotify;
  return true;
}

function passOver(requested: FirstRunStep, askable: Askable): FirstRunStep {
  if (!LATER_STEPS.includes(requested)) return requested;
  const following = LATER_STEPS.slice(LATER_STEPS.indexOf(requested));
  return following.find((step) => hasToShow(step, askable)) ?? requested;
}

function resolveBackStep(step: FirstRunStep, askable: Askable): FirstRunStep | undefined {
  if (step === "mac") return "welcome";
  const start = askable.canRead ? "welcome" : "mac";
  if (step === "switch") return start;
  if (!LATER_STEPS.includes(step)) return undefined;
  const earlier = LATER_STEPS.slice(0, LATER_STEPS.indexOf(step));
  return earlier.findLast((candidate) => hasToShow(candidate, askable)) ?? start;
}

/** It may be there without having been added yet, which linking it does too. */
function isWhatsAppInUse({ source, enabled }: AccountSummary): boolean {
  return source === "whatsapp" && enabled;
}

/** Walks through the welcome and passes over what macOS already allows, or no longer asks about. */
export function useFirstRunSteps(
  source: {
    readonly accounts: ReadonlyArray<AccountSummary>;
    readonly permissions: SystemPermissionsState;
    readonly recheckPermissions: () => Promise<void>;
  },
  canNotify: boolean,
) {
  const [chosenStep, setChosenStep] = useState(readFirstRunStep);
  const canRead = canReadMac(source.permissions);
  const canAskCalendar = canAskForCalendar(source.permissions);
  const canLink = canLinkWhatsApp() && source.accounts.some(isWhatsAppInUse);
  const askable = { canRead, canAskCalendar, canLinkWhatsApp: canLink, canNotify };

  const checkOnce = useEffectEvent(() => void source.recheckPermissions());
  useEffect(() => checkOnce(), []);

  const go = (requested: FirstRunStep) => {
    const next = requested === "mac" && canRead ? "calendar" : requested;
    saveFirstRunStep(next);
    setChosenStep(next);
  };

  const step = chosenStep === "mac" && canRead ? "switch" : passOver(chosenStep, askable);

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
