import { Sun } from "lucide-react";
import { useState } from "react";

import type {
  AccessRequestView,
  AgentChange,
  AgentConnectResult,
  AgentIcon,
  AgentKeyProblem,
  AgentRights,
} from "@airdust/contracts";
import { isWidened } from "@airdust/shared/agentRights";

import { listWaitingRequests } from "../lib/accessRequests.ts";
import { groupAccounts } from "../lib/accountGroups.ts";
import { previewChange } from "../lib/agentAccess.ts";
import type {
  AccountSummary,
  AgentConnection,
  AgentDraftDetailView,
  NavSection,
} from "../lib/workspaceTypes.ts";
import { AccessRequestPane } from "./AccessRequestPane.tsx";
import { AgentHeader } from "./AgentHeader.tsx";
import { AgentKeyNotice } from "./AgentKeyNotice.tsx";
import { AgentList } from "./AgentList.tsx";
import { AgentPane, type AgentPaneActions } from "./AgentPane.tsx";
import { AgentSetupCard } from "./AgentSetupCard.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { EmptyState } from "./ui/empty-state.tsx";

interface AgentsViewProps {
  readonly agents: ReadonlyArray<AgentConnection>;
  readonly requests: ReadonlyArray<AccessRequestView>;
  readonly onApproveRequest: (
    requestId: string,
    rights: AgentRights,
    icon: AgentIcon | undefined,
  ) => Promise<boolean>;
  readonly onSetIcon: (agentId: string, icon: AgentIcon | undefined) => void;
  readonly onDeclineRequest: (requestId: string) => Promise<boolean>;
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
  const setIcon = (icon: AgentIcon | undefined) => props.onSetIcon(id, icon);
  return (
    <main className="airdust-sheet-canvas flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <AgentHeader
        agent={agent}
        onSetIcon={setIcon}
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
          onSetIcon: setIcon,
          canOpenActivity: props.canOpenActivity,
          onNavigate: props.onNavigate,
        }}
      />
    </main>
  );
}

/**
 * Finds what is open: what the person chose, or else what was open already. Another one only opens
 * by itself when that is gone, so that nothing new replaces what is being looked at.
 */
function useOpened(
  { agents, selectedAgentId }: AgentsViewProps,
  requests: ReturnType<typeof listWaitingRequests>,
) {
  const [lastId, setLastId] = useState<string>();
  const isThere = (wantedId: string | undefined) =>
    agents.some(({ id }) => id === wantedId) ||
    requests.some(({ request }) => request.id === wantedId);
  const fallbackId = requests[0]?.request.id ?? agents[0]?.id;
  const openId = [selectedAgentId, lastId].find(isThere) ?? fallbackId;
  if (openId !== lastId) setLastId(openId);
  return {
    openRequest: requests.find(({ request }) => request.id === openId),
    openAgent: agents.find(({ id }) => id === openId),
  };
}

/** What agents ask for, the agents that may read here, and what the open one can do and did. */
export function AgentsView(props: AgentsViewProps) {
  const { agents, keyProblem } = props;
  const requests = keyProblem === undefined ? listWaitingRequests(props.requests, agents) : [];
  const { openRequest, openAgent } = useOpened(props, requests);
  const openId = openRequest?.request.id ?? openAgent?.id;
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
    if (openRequest !== undefined) {
      return (
        <AccessRequestPane
          key={openRequest.request.id}
          waiting={openRequest}
          accounts={props.accounts}
          onApprove={props.onApproveRequest}
          onDecline={props.onDeclineRequest}
        />
      );
    }
    if (openAgent === undefined) return <NoAgents onConnect={props.onConnectAgent} />;
    return <OpenedAgent key={openAgent.id} {...props} agent={openAgent} />;
  };
  return (
    <>
      <AgentList
        agents={agents}
        requests={requests}
        groups={groupAccounts(props.accounts)}
        openId={openId}
        shortcutsDisabled={props.shortcutsDisabled}
        canConnect={keyProblem === undefined && openId !== undefined}
        onOpen={props.onSelectAgent}
        onConnect={props.onConnectAgent}
        onOpenSearch={props.onOpenSearch}
      />
      {renderPane()}
    </>
  );
}
