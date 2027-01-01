import { isWidened } from "@airdust/shared/agents/agentRights";

import { focusOnShow } from "../../ui/behaviour/focusOnShow.ts";
import { IconButton } from "../../ui/controls/icon-button.tsx";
import { Icon } from "../../ui/icons/icon.tsx";
import { SettingsPageFrame } from "../../ui/settings-page-frame.tsx";
import type { useAirdustWorkspace } from "../../workspace/useAirdustWorkspace.ts";
import { canOpenActivity } from "../../workspace/workspaceSlices.ts";
import type { AgentConnection } from "../../workspace/workspaceTypes.ts";
import { groupAccounts } from "../accounts/accountGroups.ts";
import { AccessButtons } from "../agents/AccessButtons.tsx";
import { describeLastUse, previewChange } from "../agents/agentAccess.ts";
import { AgentIconButton } from "../agents/AgentIconButton.tsx";
import { AgentPane } from "../agents/AgentPane.tsx";
import { AgentSetupCard } from "../agents/AgentSetupCard.tsx";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

/** One agent: what it can reach, what of it waits and what it did, with a way back to all. */
export function SettingsAgentPage(props: {
  readonly ws: Workspace;
  readonly agent: AgentConnection;
  readonly onBack: () => void;
}) {
  const { ws, agent } = props;
  const { id } = agent;
  const setIcon = (icon: AgentConnection["icon"]) => ws.setAgentIcon(id, icon);
  return (
    <SettingsPageFrame
      title={agent.name}
      detail={describeLastUse(agent)}
      lead={
        <>
          <span className="-mr-1 -ml-2 flex">
            <IconButton ref={focusOnShow} label="All agents" onClick={props.onBack}>
              <Icon name="chevron-left" size="large" />
            </IconButton>
          </span>
          <AgentIconButton agent={agent} onSetIcon={setIcon} />
        </>
      }
      action={
        <AccessButtons
          agent={agent}
          onRevoke={() => ws.setAgentRevoked(id, true)}
          onRestore={() => ws.setAgentRevoked(id, false)}
          onRemove={() => ws.removeAgent(id)}
        />
      }
    >
      {ws.lastConnectedToken?.agentId === id && (
        <AgentSetupCard
          agent={agent}
          connection={ws.lastConnectedToken}
          onDone={() => ws.setLastConnectedToken(null)}
        />
      )}
      <AgentPane
        agent={agent}
        groups={groupAccounts(ws.accounts)}
        drafts={ws.drafts.filter(({ agentId, isWaiting }) => agentId === id && isWaiting === true)}
        actions={{
          onChange: (change) => {
            const after = previewChange(agent.rights, change, ws.accounts);
            ws.changeAgent(id, change, isWidened(agent.rights, after));
          },
          onSetIcon: setIcon,
          canOpenActivity: (entry) => canOpenActivity(ws, entry),
          onNavigate: (section, targetId, channelId) => {
            ws.setActiveModal(null);
            ws.navigateTo(section, targetId, channelId);
          },
        }}
      />
    </SettingsPageFrame>
  );
}
