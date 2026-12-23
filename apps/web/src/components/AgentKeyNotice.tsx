import { KeyRound } from "lucide-react";
import { useState } from "react";

import type { AgentKeyProblem } from "@airdust/contracts";

import { ActionButton } from "./ui/action-button.tsx";
import { EmptyState } from "./ui/empty-state.tsx";

const EXPLANATIONS: Record<AgentKeyProblem, string> = {
  unreadable:
    "Airdust cannot read its key in this Mac’s Keychain. Unlock the Keychain or allow access, then try again. Your agents will work as before.",
  missing:
    "The key Airdust keeps in this Mac’s Keychain is gone. If you can restore the Keychain from a backup, do that and try again. Otherwise start over with a new key.",
  conflict:
    "Airdust found two different keys on this Mac and will not guess which one is right. Once only the right one is left, try again. Otherwise start over with a new key.",
};
const START_OVER_WARNING =
  "Starting over disconnects every agent for good, even if the old key turns up again. You then connect them one by one.";

/** Says why no agent works right now and how to get them back, in place of the agent details. */
export function AgentKeyNotice(props: {
  readonly problem: AgentKeyProblem;
  readonly onRetry: () => Promise<boolean>;
  readonly onStartOver: () => Promise<boolean>;
}) {
  const [isBusy, setIsBusy] = useState(false);
  const [isConfirming, setIsConfirming] = useState(false);
  const run = async (action: () => Promise<boolean>) => {
    setIsBusy(true);
    try {
      await action();
    } finally {
      setIsBusy(false);
      setIsConfirming(false);
    }
  };
  const canStartOver = props.problem !== "unreadable";
  const actions = isConfirming ? (
    <>
      <ActionButton
        tone="secondary"
        size="md"
        disabled={isBusy}
        onClick={() => setIsConfirming(false)}
      >
        Cancel
      </ActionButton>
      <ActionButton
        tone="danger"
        size="md"
        disabled={isBusy}
        onClick={() => void run(props.onStartOver)}
      >
        Disconnect every agent
      </ActionButton>
    </>
  ) : (
    <>
      <ActionButton
        tone="primary"
        size="md"
        disabled={isBusy}
        onClick={() => void run(props.onRetry)}
      >
        Try again
      </ActionButton>
      {canStartOver && (
        <ActionButton
          tone="secondary"
          size="md"
          disabled={isBusy}
          onClick={() => setIsConfirming(true)}
        >
          Start over
        </ActionButton>
      )}
    </>
  );
  return (
    <main className="airdust-sheet-canvas flex h-full min-h-0 min-w-0 flex-1 flex-col items-center justify-center">
      <EmptyState
        icon={<KeyRound size={20} strokeWidth={1.75} />}
        title={isConfirming ? "Start over with a new key?" : "Agents are paused"}
        description={isConfirming ? START_OVER_WARNING : EXPLANATIONS[props.problem]}
        actions={actions}
      />
    </main>
  );
}
