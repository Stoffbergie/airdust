import { ShieldCheck } from "lucide-react";
import { useState } from "react";

import { ASSISTANT_CLIENTS, type AssistantClient } from "../lib/agentSetup.ts";
import type { AccountSummary } from "../lib/workspaceTypes.ts";
import { AgentAccountList } from "./AgentAccountList.tsx";
import { SourceSetupShell } from "./SourceSetupShell.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

interface ConnectAgentPanelProps {
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly showSteps?: boolean | undefined;
  readonly onBack: () => void;
  readonly onSkip: () => void;
  readonly onApprove: (clientLabel: string, accountIds: ReadonlyArray<string>) => void;
}

export function ConnectAgentPanel({
  accounts,
  showSteps = true,
  onBack,
  onSkip,
  onApprove,
}: ConnectAgentPanelProps) {
  const [client, setClient] = useState<AssistantClient>(ASSISTANT_CLIENTS[0]);
  const [selectedIds, setSelectedIds] = useState<ReadonlyArray<string>>([]);

  const changeAccount = (accountId: string, enabled: boolean) => {
    setSelectedIds((prev) => {
      const others = prev.filter((id) => id !== accountId);
      return enabled ? [...others, accountId] : others;
    });
  };

  return (
    <SourceSetupShell
      stepIndex={showSteps ? 5 : undefined}
      onClose={showSteps ? undefined : onSkip}
    >
      <h1 className="text-[22px] leading-[28px] font-[650] tracking-[-0.025em] text-ink">
        Connect an agent
      </h1>
      <p className="mt-1.5 mb-4 text-[13.5px] leading-5 text-ink-secondary">
        Airdust has no built-in AI. Plug in Claude Desktop, Codex, or another local assistant and
        choose which accounts it can read.
      </p>
      <div
        role="tablist"
        aria-label="Assistant client"
        className="mb-3.5 grid grid-cols-3 gap-1.5 rounded-[9px] bg-[var(--composer-seg-track)] p-1"
      >
        {ASSISTANT_CLIENTS.map((tab) => {
          const active = client.icon === tab.icon;
          return (
            <button
              key={tab.icon}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setClient(tab)}
              className={`inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-[7px] px-2.5 py-1.5 text-[12.5px] font-medium transition-colors ${
                active
                  ? "bg-[var(--composer-seg-active)] text-ink shadow-[var(--shadow-chip)]"
                  : "text-ink-muted hover:text-ink"
              }`}
            >
              <SourceBrandIcon kind={tab.icon} size={15} />
              <span className="truncate">{tab.label}</span>
            </button>
          );
        })}
      </div>
      <div className="max-h-[260px] overflow-y-auto rounded-[12px] border border-hairline bg-surface-subtle px-4">
        <AgentAccountList accounts={accounts} allowedIds={selectedIds} onChange={changeAccount} />
      </div>
      <div className="mt-6 flex items-center justify-between">
        <div className="inline-flex items-center gap-2">
          {showSteps && (
            <ActionButton tone="secondary" size="lg" onClick={onBack}>
              Back
            </ActionButton>
          )}
          <ActionButton tone="secondary" size="lg" onClick={onSkip}>
            Cancel
          </ActionButton>
        </div>
        <ActionButton
          tone="primary"
          size="lg"
          disabled={selectedIds.length === 0}
          onClick={() => onApprove(client.connectionName, selectedIds)}
        >
          <ShieldCheck size={15} strokeWidth={2} />
          <span>Connect agent</span>
        </ActionButton>
      </div>
    </SourceSetupShell>
  );
}
