import { Listbox, ListboxItem } from "@ui-sdk/react/listbox";
import { useState } from "react";

import type { AgentConnection, NavSection } from "../lib/workspaceTypes.ts";
import { AgentDetailPane } from "./AgentDetailPane.tsx";
import { ListHeaderBar } from "./ListHeaderBar.tsx";
import { ActionButton } from "./ui/action-button.tsx";

interface AgentsViewProps {
  readonly agents: ReadonlyArray<AgentConnection>;
  readonly selectedAgentId: string;
  readonly onSelectAgent: (id: string) => void;
  readonly onToggleScope: (agentId: string, scopeId: string) => void;
  readonly onSetRevoked: (agentId: string, revoked: boolean) => void;
  readonly onOpenApproveModal: () => void;
  readonly onConnectAgent: () => void;
  readonly onOpenSearch: () => void;
  readonly onNavigateActivity: (section: NavSection, inboxId?: string) => void;
}

function resolveRevokeStep(
  isRevoked: boolean,
  confirming: boolean,
): "idle" | "confirm" | "revoked" {
  if (isRevoked) {
    return "revoked";
  }
  return confirming ? "confirm" : "idle";
}

export function AgentsView({
  agents,
  selectedAgentId,
  onSelectAgent,
  onToggleScope,
  onSetRevoked,
  onOpenApproveModal,
  onConnectAgent,
  onOpenSearch,
  onNavigateActivity,
}: AgentsViewProps) {
  const [confirmingRevoke, setConfirmingRevoke] = useState(false);
  const activeAgent = agents.find((agent) => agent.id === selectedAgentId) ?? agents[0];

  if (activeAgent === undefined) {
    return null;
  }

  const isRevoked = activeAgent.revoked === true;
  const revokeStep = resolveRevokeStep(isRevoked, confirmingRevoke);

  return (
    <>
      <section className="airdust-sheet-list flex min-w-0 flex-col overflow-hidden">
        <ListHeaderBar title="Agents" showCompose={false} onOpenSearch={onOpenSearch} />
        <div className="flex flex-1 flex-col gap-1 px-2.5 py-2.5">
          <Listbox
            aria-label="Connected agents"
            activation="automatic"
            value={activeAgent.id}
            onValueChange={(next) => {
              if (next !== null) {
                onSelectAgent(next);
                setConfirmingRevoke(false);
              }
            }}
            className="flex flex-col gap-1 outline-none"
          >
            {agents.map((agent) => (
              <ListboxItem
                key={agent.id}
                value={agent.id}
                className="airdust-row flex w-full cursor-pointer flex-col gap-0.5 rounded-[8px] px-3 py-2.5 text-left outline-none data-[selected]:bg-surface-selected"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13.5px] font-semibold text-ink">{agent.name}</span>
                  {agent.statusBadge !== undefined ? (
                    <span className="rounded-full bg-surface-sunk px-2 py-0.5 text-[11px] font-semibold text-ink">
                      {agent.statusBadge}
                    </span>
                  ) : (
                    <span className="text-[11.5px] text-ink-muted tabular-nums">
                      {agent.revoked ? "Revoked" : agent.lastActive}
                    </span>
                  )}
                </div>
                <span className="text-[12.5px] text-ink-muted">
                  {agent.revoked ? "No sources enabled" : agent.summary}
                </span>
              </ListboxItem>
            ))}
          </Listbox>
          <div className="mt-auto border-t border-hairline pt-3">
            <ActionButton tone="secondary" size="md" className="w-full" onClick={onConnectAgent}>
              Connect agent
            </ActionButton>
          </div>
        </div>
      </section>

      <AgentDetailPane
        agent={activeAgent}
        revoked={isRevoked}
        revokeStep={revokeStep}
        onStartConfirm={() => setConfirmingRevoke(true)}
        onCancelConfirm={() => setConfirmingRevoke(false)}
        onConfirmRevoke={() => {
          setConfirmingRevoke(false);
          onSetRevoked(activeAgent.id, true);
        }}
        onRestore={() => onSetRevoked(activeAgent.id, false)}
        onToggleScope={(scopeId) => onToggleScope(activeAgent.id, scopeId)}
        onOpenApproveModal={onOpenApproveModal}
        onNavigateActivity={onNavigateActivity}
      />
    </>
  );
}
