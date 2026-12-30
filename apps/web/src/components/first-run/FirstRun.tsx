import { Dialog, DialogContent } from "@ui-sdk/react/dialog";
import { ChevronLeft } from "lucide-react";
import { useState } from "react";

import { readScene, STEP_COUNT } from "../../lib/firstRunScenes.ts";
import type { useAirdustWorkspace } from "../../lib/useAirdustWorkspace.ts";
import { useFirstRunSteps } from "../../lib/useFirstRunSteps.ts";
import { useNotifications } from "../../lib/useNotifications.ts";
import { HeaderWords } from "../ui/header-words.tsx";
import { FirstRunDust } from "./FirstRunDust.tsx";
import { FirstRunStepView } from "./FirstRunStepView.tsx";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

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

/** Welcomes somebody to Airdust on a new Mac, over the whole window. */
export function FirstRun({ ws, onDone }: FirstRunProps) {
  const notifications = useNotifications();
  const { step, go, goBack, canRead } = useFirstRunSteps(
    ws,
    notifications.view?.access !== "unavailable",
  );
  const [isBusy, setIsBusy] = useState(false);
  const [syncShare, setSyncShare] = useState(0);
  const scene = readScene(step, syncShare);
  return (
    <Dialog open>
      <DialogContent className="first-run">
        <FirstRunDust
          place={scene.place}
          gathered={scene.gathered}
          startsLoose={step === "welcome"}
        />
        <div className="airdust-drag-region absolute inset-x-0 top-0 h-[52px]" />
        <FirstRunStepView
          ws={ws}
          step={step}
          canRead={canRead}
          notifications={notifications}
          isBusy={isBusy}
          onBusyChange={setIsBusy}
          onSyncProgress={(percent) => setSyncShare(percent / 100)}
          go={go}
          onDone={onDone}
        />
        <div className="first-run-words airdust-no-drag">
          <HeaderWords level="window" page="welcome" />
        </div>
        {goBack !== undefined && (
          <button
            type="button"
            disabled={isBusy}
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
