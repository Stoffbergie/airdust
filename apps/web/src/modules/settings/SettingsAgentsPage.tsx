import { useState } from "react";

import { focusOnShow } from "../../ui/behaviour/focusOnShow.ts";
import { formatPastTime } from "../../ui/behaviour/pastTime.ts";
import { ActionButton } from "../../ui/controls/action-button.tsx";
import { EmptyState } from "../../ui/empty-state.tsx";
import { AgentMark } from "../../ui/icons/agent-mark.tsx";
import { Icon } from "../../ui/icons/icon.tsx";
import { SettingGroup } from "../../ui/setting-row.tsx";
import { SettingsPageFrame } from "../../ui/settings-page-frame.tsx";
import type { useAirdustWorkspace } from "../../workspace/useAirdustWorkspace.ts";
import type { AgentConnection } from "../../workspace/workspaceTypes.ts";
import { groupAccounts } from "../accounts/accountGroups.ts";
import { describeAccess } from "../agents/agentAccess.ts";
import { AgentKeyNotice } from "../agents/AgentKeyNotice.tsx";
import { SettingsAgentPage } from "./SettingsAgentPage.tsx";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

/** Goes to the steps that connect an agent, which come back to this page. */
function startConnecting(ws: Workspace): void {
  ws.setActiveModal(null);
  ws.setSetupOrigin("agents");
  ws.setSetupStep("agent");
}

function AgentRow(props: {
  readonly agent: AgentConnection;
  readonly access: string;
  readonly takesFocus: boolean;
  readonly onOpen: () => void;
}) {
  const { agent } = props;
  return (
    <button
      ref={props.takesFocus ? focusOnShow : undefined}
      type="button"
      onClick={props.onOpen}
      className="flex min-h-[58px] w-full cursor-pointer items-center gap-3 px-4 py-2 text-left -outline-offset-2 hover:bg-ink/4"
    >
      <span className="flex w-8 shrink-0 justify-center">
        <AgentMark agent={agent} size={32} />
      </span>
      <span className="min-w-0 flex-1">
        <span
          className={`block truncate text-[14.5px] leading-5 font-semibold ${agent.revoked ? "text-ink-muted" : "text-ink"}`}
        >
          {agent.name}
        </span>
        <span className="block truncate text-[13px] leading-[18px] text-ink-muted">
          {props.access}
        </span>
      </span>
      {agent.lastActive !== undefined && (
        <span className="shrink-0 text-[13px] text-ink-muted tabular-nums">
          {formatPastTime(agent.lastActive)}
        </span>
      )}
      <Icon name="chevron-right" className="shrink-0 text-ink-muted" />
    </button>
  );
}

/** Every agent with what it may do. One that is pressed opens on a page of its own. */
export function SettingsAgentsPage({ ws }: { readonly ws: Workspace }) {
  const [lastOpenId, setLastOpenId] = useState<string>();
  const keyProblem = ws.snapshot?.agentKeyProblem;
  if (keyProblem !== undefined) {
    return (
      <SettingsPageFrame title="Agents">
        <AgentKeyNotice
          problem={keyProblem}
          onRetry={ws.retryAgentKey}
          onStartOver={ws.startAgentsOver}
        />
      </SettingsPageFrame>
    );
  }
  const openAgent = ws.agents.find(({ id }) => id === ws.selectedAgentId);
  if (openAgent !== undefined) {
    const goBack = () => {
      setLastOpenId(openAgent.id);
      ws.setSelectedAgentId("");
    };
    return <SettingsAgentPage key={openAgent.id} ws={ws} agent={openAgent} onBack={goBack} />;
  }
  if (ws.agents.length === 0) {
    return (
      <SettingsPageFrame title="Agents">
        <EmptyState
          icon={<Icon name="agent" size="large" />}
          title="No agents yet"
          description="Let Claude Desktop, Codex or another app on this Mac read the accounts you choose."
          actions={
            <ActionButton tone="primary" size="md" onClick={() => startConnecting(ws)}>
              Connect an agent
            </ActionButton>
          }
        />
      </SettingsPageFrame>
    );
  }
  const groups = groupAccounts(ws.accounts);
  return (
    <SettingsPageFrame
      title="Agents"
      action={
        <ActionButton tone="soft" onClick={() => startConnecting(ws)}>
          Connect an agent
        </ActionButton>
      }
    >
      <SettingGroup>
        {ws.agents.map((agent) => (
          <AgentRow
            key={agent.id}
            agent={agent}
            access={describeAccess(agent, groups)}
            takesFocus={agent.id === lastOpenId}
            onOpen={() => ws.setSelectedAgentId(agent.id)}
          />
        ))}
      </SettingGroup>
      <p className="-mt-3.5 text-[13px] leading-[18px] text-ink-muted">
        When an agent asks for access, it stands at the top of Chats.
      </p>
    </SettingsPageFrame>
  );
}
