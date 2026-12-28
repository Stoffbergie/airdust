import { Sun } from "lucide-react";

import type { AgentChange, AgentConnectResult, AgentKeyProblem } from "@airdust/contracts";
import { isWidened } from "@airdust/shared/agentRights";

import { groupAccounts } from "../lib/accountGroups.ts";
import { previewChange } from "../lib/agentAccess.ts";
import type {
  AccountSummary,
  AgentConnection,
  AgentDraftDetailView,
  NavSection,
} from "../lib/workspaceTypes.ts";
import { AgentHeader } from "./AgentHeader.tsx";
import { AgentKeyNotice } from "./AgentKeyNotice.tsx";
import { AgentList } from "./AgentList.tsx";
import { AgentPane, type AgentPaneActions } from "./AgentPane.tsx";
import { AgentSetupCard } from "./AgentSetupCard.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { EmptyState } from "./ui/empty-state.tsx";

interface AgentsViewProps {
  readonly agents: ReadonlyArray<AgentConnection>;
  readonly drafts: ReadonlyArray<AgentDraftDetailView>;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly keyProblem: AgentKeyProblem | undefined;
  readonly onRetryKey: () => Promise<boolean>;
  readonly onStartOver: () => Promise<boolean>;
  readonly selectedAgentId: string;
  readonly shortcutsDisabled: boolean;
  readonly onSelectAgent: (id: string) => void;
  readonly lastConnectedToken: AgentConnectResult | null;
  readonly onDismissToken: () => void;
  readonly onChangeAgent: (agentId: string, change: AgentChange, isWidening: boolean) => void;
  readonly onSetRevoked: (agentId: string, revoked: boolean) => Promise<boolean>;
  readonly onRemoveAgent: (agentId: string) => Promise<boolean>;
  readonly onConnectAgent: () => void;
  readonly onOpenSearch: () => void;
  readonly canOpenActivity: AgentPaneActions["canOpenActivity"];
  readonly onNavigate: (section: NavSection, targetId?: string, channelId?: string) => void;
}

function NoAgents({ onConnect }: { readonly onConnect: () => void }) {
  return (
    <main className="airdust-sheet-canvas flex h-full min-h-0 min-w-0 flex-1 flex-col items-center justify-center">
      <EmptyState
        icon={<Sun size={20} strokeWidth={1.75} />}
        title="No agents yet"
        description="Let Claude Desktop, Codex or another app on this Mac read the accounts you choose."
        actions={
          <ActionButton tone="primary" size="md" onClick={onConnect}>
            Connect an agent
          </ActionButton>
        }
      />
    </main>
  );
}

function OpenedAgent(props: AgentsViewProps & { readonly agent: AgentConnection }) {
  const { agent, lastConnectedToken } = props;
  const { id } = agent;
  return (
    <main className="airdust-sheet-canvas flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <AgentHeader
        agent={agent}
        onRevoke={() => props.onSetRevoked(id, true)}
        onRestore={() => props.onSetRevoked(id, false)}
        onRemove={() => props.onRemoveAgent(id)}
      />
      {lastConnectedToken?.agentId === id && (
        <AgentSetupCard
          agent={agent}
          connection={lastConnectedToken}
          onDone={props.onDismissToken}
        />
      )}
      <AgentPane
        agent={agent}
        groups={groupAccounts(props.accounts)}
        drafts={props.drafts.filter(
          ({ agentId, isWaiting }) => agentId === id && isWaiting === true,
        )}
        actions={{
          onChange: (change) => {
            const after = previewChange(agent.rights, change, props.accounts);
            props.onChangeAgent(id, change, isWidened(agent.rights, after));
          },
          canOpenActivity: props.canOpenActivity,
          onNavigate: props.onNavigate,
        }}
      />
    </main>
  );
}

/** The agents that may read here, and for the open one what it can read and do and what it did. */
export function AgentsView(props: AgentsViewProps) {
  const { agents, keyProblem } = props;
  const opened = agents.find(({ id }) => id === props.selectedAgentId) ?? agents[0];
  const renderPane = () => {
    if (keyProblem !== undefined) {
      return (
        <AgentKeyNotice
          problem={keyProblem}
          onRetry={props.onRetryKey}
          onStartOver={props.onStartOver}
        />
      );
    }
    if (opened === undefined) return <NoAgents onConnect={props.onConnectAgent} />;
    return <OpenedAgent key={opened.id} {...props} agent={opened} />;
  };
  return (
    <>
      <AgentList
        agents={agents}
        groups={groupAccounts(props.accounts)}
        openId={opened?.id}
        shortcutsDisabled={props.shortcutsDisabled}
        canConnect={keyProblem === undefined && opened !== undefined}
        onOpen={props.onSelectAgent}
        onConnect={props.onConnectAgent}
        onOpenSearch={props.onOpenSearch}
      />
      {renderPane()}
    </>
  );
}
