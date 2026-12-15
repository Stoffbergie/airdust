import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from "react";

import type { DesktopSettingsPane, DesktopSetupStatus } from "@teamdust/contracts";

import {
  patchSetupStatus,
  useKeychainUnlock,
  usePermissionActions,
  useSessionProbe,
} from "./setupActions.ts";
import {
  readSetupPreviewScenario,
  resolveActiveSetupStep,
  resolveSessionSetupSteps,
  type SetupFlowInputs,
  type SetupSessionProbe,
  type SetupStepId,
} from "./setupState.ts";

const RECHECK_INTERVAL_MS = 1_500;

export interface SetupController {
  readonly loading: boolean;
  readonly status: DesktopSetupStatus | null;
  readonly activeStep: SetupStepId | null;
  readonly sessionSteps: ReadonlyArray<SetupStepId>;
  readonly session: SetupSessionProbe;
  readonly unlocking: boolean;
  readonly unlockError: string | null;
  readonly requestingMedia: "microphone" | "camera" | null;
  readonly refreshStatus: () => void;
  readonly probeSession: () => void;
  readonly openSettings: (pane: DesktopSettingsPane) => void;
  readonly openTeams: () => void;
  readonly relaunch: () => void;
  readonly unlockKeychain: () => void;
  readonly allowNotifications: () => void;
  readonly requestMedia: (kind: "microphone" | "camera") => void;
  readonly continueStep: (step: SetupStepId) => void;
  readonly finishSetup: () => void;
}

function canRunSetupGate(preview: DesktopSetupStatus | null): boolean {
  return preview !== null || typeof window.teamdustDesktop?.getSetupStatus === "function";
}

function openSystemSettings(pane: DesktopSettingsPane): void {
  void window.teamdustDesktop?.openSystemSettings(pane);
}

function openTeamsDesktopApp(): void {
  void window.teamdustDesktop?.openTeamsApp();
}

function relaunchDesktopApp(): void {
  window.teamdustDesktop?.relaunchApp();
}

function useSetupStatusSource(preview: DesktopSetupStatus | null) {
  const gateEnabled = canRunSetupGate(preview);
  const [status, setStatus] = useState<DesktopSetupStatus | null>(preview);
  const [loading, setLoading] = useState<boolean>(gateEnabled && preview === null);

  const refreshStatus = useCallback(() => {
    if (preview !== null) return;
    const desktop = window.teamdustDesktop;
    if (desktop === undefined) return;
    void desktop
      .getSetupStatus()
      .then((next) => {
        setStatus(next);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, [preview]);

  useEffect(() => {
    if (!gateEnabled || preview !== null) return;
    refreshStatus();
    window.addEventListener("focus", refreshStatus);
    return () => window.removeEventListener("focus", refreshStatus);
  }, [gateEnabled, preview, refreshStatus]);

  return { status, setStatus, loading, refreshStatus };
}

function useStepEffects(options: {
  readonly activeStep: SetupStepId | null;
  readonly seenSteps: ReadonlyArray<SetupStepId>;
  readonly setSeenSteps: Dispatch<SetStateAction<ReadonlyArray<SetupStepId>>>;
  readonly preview: DesktopSetupStatus | null;
  readonly refreshStatus: () => void;
  readonly shouldAutoProbe: boolean;
  readonly probeSession: () => void;
}) {
  const {
    activeStep,
    seenSteps,
    setSeenSteps,
    preview,
    refreshStatus,
    shouldAutoProbe,
    probeSession,
  } = options;

  useEffect(() => {
    if (activeStep === null || seenSteps.includes(activeStep)) return;
    const timer = window.setTimeout(() => {
      setSeenSteps((prev) => (prev.includes(activeStep) ? prev : [...prev, activeStep]));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [activeStep, seenSteps, setSeenSteps]);

  useEffect(() => {
    if (activeStep === null || preview !== null) return;
    const interval = window.setInterval(refreshStatus, RECHECK_INTERVAL_MS);
    return () => window.clearInterval(interval);
  }, [activeStep, preview, refreshStatus]);

  useEffect(() => {
    if (!shouldAutoProbe) return;
    const timer = window.setTimeout(probeSession, 0);
    return () => window.clearTimeout(timer);
  }, [shouldAutoProbe, probeSession]);
}

function useStepProgression(options: {
  readonly preview: DesktopSetupStatus | null;
  readonly status: DesktopSetupStatus | null;
  readonly setStatus: Dispatch<SetStateAction<DesktopSetupStatus | null>>;
  readonly seenSteps: ReadonlyArray<SetupStepId>;
  readonly sessionReady: boolean;
}) {
  const { preview, status, setStatus, seenSteps, sessionReady } = options;
  const [continuedSteps, setContinuedSteps] = useState<ReadonlyArray<SetupStepId>>([]);

  const finishSetup = useCallback(() => {
    setContinuedSteps(["fullDiskAccess", "keychain", "notifications", "media"]);
    if (preview !== null) {
      setStatus((prev) => patchSetupStatus(prev, { completed: true }));
      return;
    }
    void window.teamdustDesktop?.completeSetup().then((next) => setStatus(next));
  }, [preview, setStatus]);

  const continueStep = useCallback(
    (step: SetupStepId) => {
      const nextContinued = continuedSteps.includes(step)
        ? continuedSteps
        : [...continuedSteps, step];
      setContinuedSteps(nextContinued);
      if (status === null || status.completed) return;
      const nextStep = resolveActiveSetupStep({
        status,
        seenSteps,
        continuedSteps: nextContinued,
        sessionReady,
      });
      if (nextStep === null) finishSetup();
    },
    [continuedSteps, finishSetup, seenSteps, sessionReady, status],
  );

  return { continuedSteps, continueStep, finishSetup };
}

function buildFlowInputs(options: {
  readonly preview: DesktopSetupStatus | null;
  readonly status: DesktopSetupStatus | null;
  readonly seenSteps: ReadonlyArray<SetupStepId>;
  readonly continuedSteps: ReadonlyArray<SetupStepId>;
  readonly sessionReady: boolean;
}): SetupFlowInputs | null {
  const { preview, status, seenSteps, continuedSteps, sessionReady } = options;
  if (status === null) return null;
  if (preview === null && status.platform !== "darwin") return null;
  return { status, seenSteps, continuedSteps, sessionReady };
}

function shouldProbeOnEnter(
  activeStep: SetupStepId | null,
  status: DesktopSetupStatus | null,
  sessionStatus: SetupSessionProbe["status"],
): boolean {
  return (
    activeStep === "keychain" &&
    status !== null &&
    status.teamsData === "readable" &&
    status.keychainCached &&
    sessionStatus === "idle"
  );
}

/** Coordinates macOS desktop permission polling, Keychain unlock, and once-off setup progression. */
export function useSetupController(): SetupController {
  const [preview] = useState<DesktopSetupStatus | null>(() => readSetupPreviewScenario());
  const { status, setStatus, loading, refreshStatus } = useSetupStatusSource(preview);
  const [seenSteps, setSeenSteps] = useState<ReadonlyArray<SetupStepId>>([]);
  const { session, probeSession } = useSessionProbe(preview, refreshStatus);
  const keychain = useKeychainUnlock({ preview, setStatus, refreshStatus, probeSession });
  const permissions = usePermissionActions(preview, setStatus);
  const progression = useStepProgression({
    preview,
    status,
    setStatus,
    seenSteps,
    sessionReady: session.status === "ready",
  });

  const flowInputs = buildFlowInputs({
    preview,
    status,
    seenSteps,
    continuedSteps: progression.continuedSteps,
    sessionReady: session.status === "ready",
  });
  const activeStep = flowInputs === null ? null : resolveActiveSetupStep(flowInputs);
  const sessionSteps =
    flowInputs === null || activeStep === null
      ? []
      : resolveSessionSetupSteps(flowInputs, activeStep);

  useStepEffects({
    activeStep,
    seenSteps,
    setSeenSteps,
    preview,
    refreshStatus,
    shouldAutoProbe: shouldProbeOnEnter(activeStep, status, session.status),
    probeSession,
  });

  return {
    loading,
    status,
    activeStep,
    sessionSteps,
    session,
    ...keychain,
    ...permissions,
    refreshStatus,
    probeSession,
    openSettings: openSystemSettings,
    openTeams: openTeamsDesktopApp,
    relaunch: relaunchDesktopApp,
    continueStep: progression.continueStep,
    finishSetup: progression.finishSetup,
  };
}
