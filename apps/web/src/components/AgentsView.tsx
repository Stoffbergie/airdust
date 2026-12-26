import { Listbox, ListboxItem } from "@ui-sdk/react/listbox";
import { Sun } from "lucide-react";
import { useState } from "react";

import type { AgentConnectResult, AgentKeyProblem } from "@airdust/contracts";

import { formatPastTime } from "../lib/pastTime.ts";
import type { AccountSummary, AgentConnection, NavSection } from "../lib/workspaceTypes.ts";
import { AgentDetailPane } from "./AgentDetailPane.tsx";
import { AgentKeyNotice } from "./AgentKeyNotice.tsx";
import { AgentSetupCard } from "./AgentSetupCard.tsx";
import { ListHeaderBar } from "./ListHeaderBar.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { EmptyState } from "./ui/empty-state.tsx";

interface AccessChange {
  readonly agentId: string;
  readonly action: "revoke" | "remove";
}

interface AgentsViewProps {
  readonly agents: ReadonlyArray<AgentConnection>;
  readonly keyProblem: AgentKeyProblem | undefined;
  readonly onRetryKey: () => Promise<boolean>;
  readonly onStartOver: () => Promise<boolean>;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly selectedAgentId: string;
  readonly lastConnectedToken: AgentConnectResult | null;
  readonly onDismissToken: () => void;
  readonly onSelectAgent: (id: string) => void;
  readonly onChangeAccounts: (
    agentId: string,
    accountIds: ReadonlyArray<string>,
    enabled: boolean,
  ) => void;
  readonly onSetRevoked: (agentId: string, revoked: boolean) => Promise<boolean>;
  readonly onRemoveAgent: (agentId: string) => Promise<boolean>;
  readonly onConnectAgent: () => void;
  readonly onOpenSearch: () => void;
  readonly canOpenActivity: (entry: AgentConnection["activity"][number]) => boolean;
  readonly onNavigateActivity: (section: NavSection, targetId?: string, channelId?: string) => void;
}

function AgentsListSidebar(props: {
  readonly agents: ReadonlyArray<AgentConnection>;
  readonly activeAgentId: string | undefined;
  readonly canConnect: boolean;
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
              const lastUsed =
                agent.lastActive === undefined ? "" : formatPastTime(agent.lastActive);
              return (
                <ListboxItem
                  key={agent.id}
                  value={agent.id}
                  className="airdust-row flex w-full cursor-pointer flex-col gap-0.5 rounded-[8px] px-3 py-2 text-left outline-none focus-visible:outline-none data-[selected]:bg-surface-selected"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-[13.5px] font-semibold ${
                        agent.revoked ? "text-ink-muted" : "text-ink"
                      }`}
                    >
                      {agent.name}
                    </span>
                    <span className="text-[11.5px] text-ink-muted tabular-nums">
                      {agent.revoked ? "Revoked" : lastUsed}
                    </span>
                  </div>
                  <span className="text-[12.5px] text-ink-muted">{agent.summary}</span>
                </ListboxItem>
              );
            })}
          </Listbox>
          {props.canConnect && (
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
  const [confirming, setConfirming] = useState<AccessChange | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const activeAgent =
    props.agents.find((agent) => agent.id === props.selectedAgentId) ?? props.agents[0];
  const isRevoked = activeAgent?.revoked ?? false;
  const action = isRevoked ? "remove" : "revoke";

  const confirmAccessChange = async (change: AccessChange) => {
    setIsBusy(true);
    try {
      if (change.action === "remove") {
        await props.onRemoveAgent(change.agentId);
      } else {
        await props.onSetRevoked(change.agentId, true);
      }
    } finally {
      setIsBusy(false);
      setConfirming(null);
    }
  };

  const list = (
    <AgentsListSidebar
      agents={props.agents}
      activeAgentId={activeAgent?.id}
      canConnect={props.keyProblem === undefined}
      onSelectAgent={(id) => {
        props.onSelectAgent(id);
        setConfirming(null);
      }}
      onConnectAgent={props.onConnectAgent}
      onOpenSearch={props.onOpenSearch}
    />
  );
  if (props.keyProblem !== undefined) {
    return (
      <>
        {list}
        <AgentKeyNotice
          problem={props.keyProblem}
          onRetry={props.onRetryKey}
          onStartOver={props.onStartOver}
        />
      </>
    );
  }

  return (
    <>
      {list}
      {activeAgent !== undefined ? (
        <div className="airdust-sheet-canvas flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {props.lastConnectedToken?.agentId === activeAgent.id && (
            <AgentSetupCard
              agent={activeAgent}
              connection={props.lastConnectedToken}
              onDone={props.onDismissToken}
            />
          )}
          <AgentDetailPane
            agent={activeAgent}
            accounts={props.accounts}
            revoked={isRevoked}
            isConfirming={confirming?.agentId === activeAgent.id && confirming.action === action}
            isBusy={isBusy}
            onStartConfirm={() => setConfirming({ agentId: activeAgent.id, action })}
            onCancelConfirm={() => setConfirming(null)}
            onConfirm={() => void confirmAccessChange({ agentId: activeAgent.id, action })}
            onRestore={() => void props.onSetRevoked(activeAgent.id, false)}
            onChangeAccount={(accountId, enabled) =>
              props.onChangeAccounts(activeAgent.id, [accountId], enabled)
            }
            canOpenActivity={props.canOpenActivity}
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
