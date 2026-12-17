import { Listbox, ListboxItem } from "@ui-sdk/react/listbox";
import { toast } from "@ui-sdk/react/toast";
import { Copy, Sun, X } from "lucide-react";
import { useState } from "react";

import type { AgentConnection, NavSection } from "../lib/workspaceTypes.ts";
import { AgentDetailPane } from "./AgentDetailPane.tsx";
import { ListHeaderBar } from "./ListHeaderBar.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { EmptyState } from "./ui/empty-state.tsx";

interface AgentsViewProps {
  readonly agents: ReadonlyArray<AgentConnection>;
  readonly selectedAgentId: string;
  readonly lastConnectedToken?: { readonly agentId: string; readonly token: string } | null;
  readonly onDismissToken?: () => void;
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

function OneTimeTokenBanner(props: { readonly token: string; readonly onDismiss: () => void }) {
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(props.token);
      toast("Copied one-time agent bearer token");
    } catch {
      toast("Unable to access clipboard");
    }
  };
  return (
    <div className="shrink-0 border-b border-hairline bg-surface-subtle px-6 py-3">
      <div className="mx-auto flex max-w-[740px] flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[12.5px] font-semibold text-ink">
            One-time bearer token (shown once — stored hashed in SQLite)
          </div>
          <code className="mt-0.5 block truncate font-mono text-[11.5px] text-ink-secondary">
            AIRDUST_TOKEN={props.token}
          </code>
        </div>
        <div className="inline-flex items-center gap-1.5">
          <ActionButton tone="secondary" size="sm" onClick={() => void handleCopy()}>
            <Copy size={12.5} strokeWidth={1.9} />
            <span>Copy token</span>
          </ActionButton>
          <button
            type="button"
            onClick={props.onDismiss}
            aria-label="Dismiss token banner"
            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-ink-muted hover:bg-surface-hover hover:text-ink"
          >
            <X size={14} strokeWidth={2} />
          </button>
        </div>
      </div>
    </div>
  );
}

function AgentsListSidebar(props: {
  readonly agents: ReadonlyArray<AgentConnection>;
  readonly activeAgentId: string | undefined;
  readonly onSelectAgent: (id: string) => void;
  readonly onConnectAgent: () => void;
  readonly onOpenSearch: () => void;
}) {
  return (
    <section className="airdust-sheet-list flex min-w-0 flex-col overflow-hidden">
      <ListHeaderBar title="Agents" showCompose={false} onOpenSearch={props.onOpenSearch} />
      {props.activeAgentId === undefined ? (
        <div className="flex flex-1 flex-col items-start px-4 py-4 text-[12.5px] text-ink-muted">
          No agents connected yet.
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col px-2 py-2">
          <Listbox
            aria-label="Connected agents"
            activation="automatic"
            value={props.activeAgentId}
            onValueChange={(next) => {
              if (next !== null) props.onSelectAgent(next);
            }}
            className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto outline-none focus-visible:outline-none"
          >
            {props.agents.map((agent) => {
              const isPaused =
                agent.revoked || (agent.lastActive ?? "").toLowerCase().includes("paused");
              return (
                <ListboxItem
                  key={agent.id}
                  value={agent.id}
                  className="airdust-row flex w-full cursor-pointer flex-col gap-0.5 rounded-[8px] px-3 py-2 text-left outline-none focus-visible:outline-none data-[selected]:bg-surface-selected"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-[13.5px] font-semibold ${
                        isPaused ? "text-ink-muted" : "text-ink"
                      }`}
                    >
                      {agent.name}
                    </span>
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
              );
            })}
          </Listbox>
          {props.agents.length > 0 && (
            <div className="mt-2 shrink-0 border-t border-hairline pt-2.5">
              <ActionButton
                tone="secondary"
                size="md"
                className="w-full"
                onClick={props.onConnectAgent}
              >
                Connect agent
              </ActionButton>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/** Agents section showing connected local CLI/MCP agents, scopes, and one-time minted tokens. */
export function AgentsView(props: AgentsViewProps) {
  const [confirmingRevoke, setConfirmingRevoke] = useState(false);
  const activeAgent =
    props.agents.find((agent) => agent.id === props.selectedAgentId) ?? props.agents[0];
  const isRevoked = activeAgent?.revoked ?? false;
  const revokeStep = resolveRevokeStep(isRevoked, confirmingRevoke);
  const showTokenBanner =
    activeAgent !== undefined &&
    props.lastConnectedToken !== null &&
    props.lastConnectedToken !== undefined &&
    props.lastConnectedToken.agentId === activeAgent.id;

  return (
    <>
      <AgentsListSidebar
        agents={props.agents}
        activeAgentId={activeAgent?.id}
        onSelectAgent={(id) => {
          props.onSelectAgent(id);
          setConfirmingRevoke(false);
        }}
        onConnectAgent={props.onConnectAgent}
        onOpenSearch={props.onOpenSearch}
      />
      {activeAgent !== undefined ? (
        <div className="airdust-sheet-canvas flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {showTokenBanner && (
            <OneTimeTokenBanner
              token={props.lastConnectedToken.token}
              onDismiss={() => props.onDismissToken?.()}
            />
          )}
          <AgentDetailPane
            agent={activeAgent}
            revoked={isRevoked}
            revokeStep={revokeStep}
            onStartConfirm={() => setConfirmingRevoke(true)}
            onCancelConfirm={() => setConfirmingRevoke(false)}
            onConfirmRevoke={() => {
              setConfirmingRevoke(false);
              props.onSetRevoked(activeAgent.id, true);
            }}
            onRestore={() => props.onSetRevoked(activeAgent.id, false)}
            onToggleScope={(scopeId) => props.onToggleScope(activeAgent.id, scopeId)}
            onOpenApproveModal={props.onOpenApproveModal}
            onNavigateActivity={props.onNavigateActivity}
          />
        </div>
      ) : (
        <main className="airdust-sheet-canvas flex h-full min-h-0 min-w-0 flex-1 flex-col items-center justify-center">
          <EmptyState
            icon={<Sun size={20} strokeWidth={1.75} />}
            title="No agents connected"
            description="Connect Claude Desktop, Codex, or another local assistant with explicit per-account permissions."
            actions={
              <ActionButton tone="primary" size="md" onClick={props.onConnectAgent}>
                Connect an agent
              </ActionButton>
            }
          />
        </main>
      )}
    </>
  );
}
