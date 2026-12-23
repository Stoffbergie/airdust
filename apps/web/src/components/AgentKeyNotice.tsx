import { KeyRound } from "lucide-react";
import { useState } from "react";

import type { AgentKeyProblem } from "@airdust/contracts";

import { ActionButton } from "./ui/action-button.tsx";
import { EmptyState } from "./ui/empty-state.tsx";

const EXPLANATIONS: Record<AgentKeyProblem, string> = {
  unreadable:
    "Airdust cannot read its key in this Mac’s Keychain. Unlock the Keychain or allow access, then try again. Your agents will work as before.",
  missing:
    "The key Airdust keeps in this Mac’s Keychain is gone. If you can restore the Keychain from a backup, do that and try again. Your agents will work as before.",
  conflict:
    "Airdust found two different keys on this Mac and will not guess which one is right. Once only the right one is left, try again.",
};

/** Says why no agent works right now and how to get them back, in place of the agent details. */
export function AgentKeyNotice(props: {
  readonly problem: AgentKeyProblem;
  readonly onRetry: () => Promise<boolean>;
}) {
  const [isBusy, setIsBusy] = useState(false);
  const retry = async () => {
    setIsBusy(true);
    try {
      await props.onRetry();
    } finally {
      setIsBusy(false);
    }
  };
  return (
    <main className="airdust-sheet-canvas flex h-full min-h-0 min-w-0 flex-1 flex-col items-center justify-center">
      <EmptyState
        icon={<KeyRound size={20} strokeWidth={1.75} />}
        title="Agents are paused"
        description={EXPLANATIONS[props.problem]}
        actions={
          <ActionButton tone="primary" size="md" disabled={isBusy} onClick={() => void retry()}>
            Try again
          </ActionButton>
        }
      />
    </main>
  );
}
