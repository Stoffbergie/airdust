import { ArrowUpRightIcon, KeyRoundIcon, UserCheckIcon } from "lucide-react";

import type { SetupSessionProbe } from "../lib/setupState.ts";
import { Button } from "./ui/button.tsx";
import {
  GateItemIcon,
  GatePlate,
  GateRow,
  GateScreen,
  GateStatusCircle,
  type GateProgress,
} from "./ui/gate-screen.tsx";
import { ICON, SMALL_ICON } from "./ui/icons.tsx";

interface SetupKeychainStepProps {
  readonly keychainCached: boolean;
  readonly unlocking: boolean;
  readonly unlockError: string | null;
  readonly session: SetupSessionProbe;
  readonly progress: GateProgress | null;
  readonly onUnlockKeychain: () => void;
  readonly onOpenTeams: () => void;
  readonly onRecheck: () => void;
  readonly onContinue: () => void;
}

function describeSessionRow(keychainCached: boolean, session: SetupSessionProbe): string {
  if (!keychainCached) return "Checks once Keychain is unlocked";
  if (session.status === "checking" || session.status === "idle") {
    return "Checking Microsoft Teams session…";
  }
  if (session.status === "ready") {
    if (session.accounts.length === 1) return session.accounts[0] ?? "1 account ready";
    return `${session.accounts.length} accounts ready`;
  }
  if (session.status === "empty") return "Sign in to Microsoft Teams, then check again";
  return session.error ?? "Could not read your Teams session";
}

function KeychainStepActions({
  keychainCached,
  unlocking,
  sessionReady,
  onUnlockKeychain,
  onOpenTeams,
  onRecheck,
  onContinue,
}: {
  readonly keychainCached: boolean;
  readonly unlocking: boolean;
  readonly sessionReady: boolean;
  readonly onUnlockKeychain: () => void;
  readonly onOpenTeams: () => void;
  readonly onRecheck: () => void;
  readonly onContinue: () => void;
}) {
  if (keychainCached && sessionReady) {
    return (
      <Button tone="main" onClick={onContinue} data-continue="">
        Continue
      </Button>
    );
  }
  if (!keychainCached) {
    return (
      <>
        <Button tone="main" disabled={unlocking} onClick={onUnlockKeychain}>
          {unlocking ? "Waiting for Keychain…" : "Allow Keychain access"}
        </Button>
        <Button tone="plain" onClick={onRecheck}>
          Check again
        </Button>
      </>
    );
  }
  return (
    <>
      <Button tone="main" onClick={onOpenTeams}>
        <span>Open Microsoft Teams</span>
        <ArrowUpRightIcon {...SMALL_ICON} aria-hidden="true" />
      </Button>
      <Button tone="plain" onClick={onRecheck}>
        Check again
      </Button>
    </>
  );
}

/** Once-off Keychain unlock and signed-in Teams account verification step. */
export function SetupKeychainStep({
  keychainCached,
  unlocking,
  unlockError,
  session,
  progress,
  onUnlockKeychain,
  onOpenTeams,
  onRecheck,
  onContinue,
}: SetupKeychainStepProps) {
  const sessionReady = keychainCached && session.status === "ready";
  const note = unlockError ?? (session.status === "error" ? session.error : null);

  return (
    <GateScreen
      title="Connect Microsoft Teams"
      lead="Teamdust reads your Teams encryption key from macOS Keychain once, then caches it privately so it won’t keep asking."
      progress={progress}
    >
      <GatePlate>
        <GateRow>
          <div className="flex min-w-0 items-center gap-2.5">
            <GateItemIcon>
              <KeyRoundIcon {...ICON} aria-hidden="true" />
            </GateItemIcon>
            <div className="flex min-w-0 flex-col">
              <span className="text-ui leading-[18px] font-medium text-fg">macOS Keychain</span>
              <span className="mt-0.5 truncate text-meta text-muted">
                Microsoft Teams Safe Storage
              </span>
            </div>
          </div>
          <GateStatusCircle
            done={keychainCached}
            label={keychainCached ? "Keychain access cached" : "Keychain access required"}
          />
        </GateRow>

        <GateRow>
          <div className="flex min-w-0 items-center gap-2.5">
            <GateItemIcon>
              <UserCheckIcon {...ICON} aria-hidden="true" />
            </GateItemIcon>
            <div className="flex min-w-0 flex-col">
              <span className="text-ui leading-[18px] font-medium text-fg">Signed-in session</span>
              <span className="mt-0.5 truncate text-meta text-muted">
                {describeSessionRow(keychainCached, session)}
              </span>
            </div>
          </div>
          <GateStatusCircle
            done={sessionReady}
            label={
              sessionReady ? "Microsoft Teams session ready" : "Microsoft Teams session not ready"
            }
          />
        </GateRow>
      </GatePlate>

      <div className="mt-5 flex flex-wrap items-center gap-2">
        <KeychainStepActions
          keychainCached={keychainCached}
          unlocking={unlocking}
          sessionReady={sessionReady}
          onUnlockKeychain={onUnlockKeychain}
          onOpenTeams={onOpenTeams}
          onRecheck={onRecheck}
          onContinue={onContinue}
        />
      </div>

      {note === null ? null : (
        <p className="mt-3 text-label text-pretty text-danger" data-step-outcome="">
          {note}
        </p>
      )}
    </GateScreen>
  );
}
