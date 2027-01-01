import { useEffect, useEffectEvent, useState } from "react";

import type { useAirdustWorkspace } from "../../../workspace/useAirdustWorkspace.ts";
import { openRequest } from "../../agents/accessRequests.ts";
import { saveFirstRunStep } from "../../firstRun/firstRun.ts";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

/** Ends the setup, unless the person went to another step meanwhile. */
export async function finishOnboardingOverlay(
  ws: Workspace,
  expectedStep: Workspace["setupStep"],
  latestSetupStepRef: { readonly current: Workspace["setupStep"] },
): Promise<boolean> {
  const isCompleted = await ws.completeOnboarding();
  if (!isCompleted) return false;
  saveFirstRunStep(null);
  if (latestSetupStepRef.current !== expectedStep) return false;
  ws.setOnboardingDismissed(true);
  ws.setSetupStep(null);
  ws.setSection("inbox");
  return true;
}

/** Leaves at once, so that it never takes the person away from where they went after. */
async function leaveSetupFor(ws: Workspace, show: () => void): Promise<void> {
  ws.setOnboardingDismissed(true);
  ws.setSetupStep(null);
  show();
  if (await ws.completeOnboarding()) saveFirstRunStep(null);
}

/** Connects an assistant that is set up by hand, and shows it. */
export async function connectOnboardingAgent(
  ws: Workspace,
  request: Parameters<Workspace["connectAgent"]>[0],
): Promise<void> {
  if (await ws.connectAgent(request)) await leaveSetupFor(ws, () => ws.openSettings("agents"));
}

/** Runs something when a condition starts to hold, with what is known at that moment. */
function useWhenTrue(isTrue: boolean, run: () => void): void {
  const runNow = useEffectEvent(run);
  useEffect(() => {
    if (isTrue) runNow();
  }, [isTrue]);
}

/**
 * Shows the request of an assistant that is not connected yet once the person is at that step, also
 * when it asked while they were at another one.
 */
export function useNewcomer(ws: Workspace): void {
  const requests = ws.snapshot?.accessRequests ?? [];
  const [earlierIds] = useState(() => new Set(requests.map(({ id }) => id)));
  const newcomer = requests.find(({ id, agentId }) => agentId === undefined && !earlierIds.has(id));
  useWhenTrue(newcomer !== undefined && ws.setupStep === "agent", () => {
    if (newcomer === undefined) return;
    void leaveSetupFor(ws, () => openRequest(ws, newcomer.id));
  });
}
