import { Listbox, ListboxItem } from "@ui-sdk/react/listbox";
import { useState } from "react";

import type { AgentConnection, NavSection } from "../lib/workspaceTypes.ts";
import { ListHeaderBar } from "./ListHeaderBar.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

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

function RevokeControls({
  step,
  onChange,
}: {
  readonly step: "idle" | "confirm" | "revoked";
  readonly onChange: (next: "idle" | "confirm" | "revoked") => void;
}) {
  if (step === "confirm") {
    return (
      <div className="inline-flex items-center gap-2">
        <span className="text-[12px] text-ink-secondary">Revoke enabled sources?</span>
        <button
          type="button"
          onClick={() => onChange("idle")}
          className="h-7 cursor-pointer rounded-[7px] border border-hairline-strong bg-[var(--sheet-canvas)] px-2.5 text-[12px] text-ink"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => onChange("revoked")}
          className="h-7 cursor-pointer rounded-[7px] bg-danger px-2.5 text-[12px] font-semibold text-white"
        >
          Confirm revoke
        </button>
      </div>
    );
  }
  if (step === "revoked") {
    return (
      <div className="inline-flex items-center gap-2 text-[12.5px] font-medium text-danger">
        <span>Access revoked</span>
        <button
          type="button"
          onClick={() => onChange("idle")}
          className="cursor-pointer font-semibold text-accent-deep hover:underline"
        >
          Undo
        </button>
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={() => onChange("confirm")}
      className="airdust-press h-[30px] cursor-pointer rounded-[8px] border border-hairline-strong bg-[var(--sheet-canvas)] px-3 text-[12.5px] font-medium text-ink-secondary hover:bg-surface-hover hover:text-ink"
    >
      Revoke access
    </button>
  );
}

function AgentDetailBody({
  agent,
  revoked,
  onToggleScope,
  onNavigateActivity,
}: {
  readonly agent: AgentConnection;
  readonly revoked: boolean;
  readonly onToggleScope: (scopeId: string) => void;
  readonly onNavigateActivity: (section: NavSection, inboxId?: string) => void;
}) {
  return (
    <div className="mx-auto flex w-full max-w-[740px] flex-col px-10 py-8">
      <h2 className="text-[26px] leading-8 font-semibold tracking-[-0.025em] text-ink">
        {agent.name}
      </h2>
      <div className="mt-1 mb-6 text-[13.5px] text-ink-muted">
        Connected to {agent.client} on this Mac
      </div>

      <div className="mb-7 border-y border-hairline">
        <div className="grid grid-cols-[88px_1fr] gap-3.5 border-b border-hairline py-2.5 text-[14px]">
          <span className="font-semibold text-ink-muted">Can</span>
          <span className="text-ink">{agent.can}</span>
        </div>
        <div className="grid grid-cols-[88px_1fr] gap-3.5 py-2.5 text-[14px]">
          <span className="font-semibold text-ink-muted">Cannot</span>
          <span className="text-ink-secondary">{agent.cannot}</span>
        </div>
      </div>

      <div className="mb-7">
        <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">
          Sources this agent can see
        </div>
        {agent.scopes.map((scope) => (
          <div
            key={scope.id}
            className="flex items-center justify-between border-b border-hairline py-3 last:border-b-0"
          >
            <div className="flex items-baseline gap-2">
              <span
                className={`text-[14px] font-medium ${
                  scope.privateLocked || !scope.enabled ? "text-ink-muted" : "text-ink"
                }`}
              >
                {scope.primary}
              </span>
              <span className="text-[12.5px] text-ink-muted">{scope.sourceKind}</span>
            </div>
            {scope.privateLocked ? (
              <span className="text-[12px] font-medium text-ink-muted">Private</span>
            ) : (
              <div className="inline-flex items-center gap-3.5">
                <span
                  className={`text-[12px] font-medium ${
                    !revoked && scope.enabled && scope.accessLabel.includes("draft")
                      ? "text-accent-deep"
                      : "text-ink-muted"
                  }`}
                >
                  {!revoked && scope.enabled ? scope.accessLabel : "Off"}
                </span>
                <ToggleSwitch
                  checked={scope.enabled && !revoked}
                  disabled={revoked}
                  onChange={() => onToggleScope(scope.id)}
                  label={`Toggle ${scope.primary}`}
                />
              </div>
            )}
          </div>
        ))}
      </div>

      {agent.activity.length > 0 && (
        <div>
          <div className="mb-1 text-[12px] font-semibold text-ink-muted">Recent activity</div>
          {agent.activity.map((entry) => (
            <button
              key={entry.id}
              type="button"
              onClick={() => onNavigateActivity(entry.targetSection, entry.targetInboxId)}
              className="flex w-full cursor-pointer items-baseline justify-between gap-4 border-b border-hairline py-2.5 text-left last:border-b-0 hover:opacity-80"
            >
              <span className="text-[13.5px] text-ink">{entry.description}</span>
              <span className="shrink-0 text-[12px] text-ink-muted tabular-nums">{entry.time}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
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

  const handleRevokeChange = (next: "idle" | "confirm" | "revoked") => {
    if (next === "confirm") {
      setConfirmingRevoke(true);
      return;
    }
    setConfirmingRevoke(false);
    onSetRevoked(activeAgent.id, next === "revoked");
  };

  return (
    <>
      <section className="airdust-sheet-list flex min-w-0 flex-col overflow-hidden rounded-[14px]">
        <ListHeaderBar title="Agents" showCompose={false} onOpenSearch={onOpenSearch} />
        <div className="flex flex-1 flex-col gap-1 px-2.5 pb-3.5">
          <Listbox
            aria-label="Connected agents"
            activation="automatic"
            value={activeAgent.id}
            onValueChange={(next) => {
              if (next === null) {
                return;
              }
              onSelectAgent(next);
              setConfirmingRevoke(false);
              const chosen = agents.find((entry) => entry.id === next);
              if (chosen?.id === "research" && chosen.statusBadge !== undefined) {
                onOpenApproveModal();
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
                    <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent-deep">
                      {agent.statusBadge}
                    </span>
                  ) : (
                    <span className="text-[11.5px] text-ink-muted tabular-nums">
                      {agent.lastActive}
                    </span>
                  )}
                </div>
                <span className="text-[12.5px] text-ink-muted">{agent.summary}</span>
              </ListboxItem>
            ))}
          </Listbox>
          <div className="mt-auto border-t border-hairline pt-3">
            <button
              type="button"
              onClick={onConnectAgent}
              className="airdust-press h-[34px] w-full cursor-pointer rounded-[8px] border border-hairline-strong bg-[var(--sheet-canvas)] text-[13px] font-medium text-ink hover:bg-surface-hover"
            >
              Connect agent
            </button>
          </div>
        </div>
      </section>

      <main className="airdust-sheet-canvas flex min-w-0 flex-col overflow-hidden rounded-[14px]">
        <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-hairline px-7">
          <span className="text-[12.5px] text-ink-secondary">{activeAgent.approvedDate}</span>
          <RevokeControls step={revokeStep} onChange={handleRevokeChange} />
        </header>
        <div className="flex-1 overflow-y-auto">
          <AgentDetailBody
            agent={activeAgent}
            revoked={isRevoked}
            onToggleScope={(scopeId) => onToggleScope(activeAgent.id, scopeId)}
            onNavigateActivity={onNavigateActivity}
          />
        </div>
      </main>
    </>
  );
}
