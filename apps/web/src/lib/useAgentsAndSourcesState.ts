import { toast } from "@ui-sdk/react/toast";
import { useRef, useState } from "react";

import { INITIAL_AGENTS, INITIAL_SOURCE_CONFIGS, INITIAL_SOURCES } from "./mockAgentsData.ts";
import type {
  AgentConnection,
  ConfiguredSourceId,
  SourceConfigMap,
  SourceStatusSummary,
} from "./workspaceTypes.ts";

function countLabel(count: number, singular: string): string {
  return `${String(count)} ${count === 1 ? singular : `${singular}s`}`;
}

function summarizeAgentScopes(
  agent: AgentConnection,
  scopes: AgentConnection["scopes"],
  statusBadge: string | undefined,
): string {
  if (statusBadge !== undefined) {
    return agent.summary;
  }
  const enabledCount = scopes.filter((scope) => scope.enabled && !scope.privateLocked).length;
  return enabledCount === 0
    ? "No sources enabled"
    : `${agent.client} · ${countLabel(enabledCount, "source")}`;
}

function updateScopeList(
  agents: ReadonlyArray<AgentConnection>,
  agentId: string,
  scopeId: string,
): ReadonlyArray<AgentConnection> {
  return agents.map((agent) => {
    if (agent.id !== agentId) {
      return agent;
    }
    const scopes = agent.scopes.map((scope) =>
      scope.id === scopeId ? { ...scope, enabled: !scope.enabled } : scope,
    );
    return {
      ...agent,
      scopes,
      summary: summarizeAgentScopes(agent, scopes, agent.statusBadge),
    };
  });
}

function approveResearchInList(
  agents: ReadonlyArray<AgentConnection>,
): ReadonlyArray<AgentConnection> {
  return agents.map((agent) => {
    if (agent.id !== "research") {
      return agent;
    }
    const scopes = agent.scopes.map((scope) =>
      scope.id === "sc-r-cal"
        ? { ...scope, enabled: true, accessLabel: "Read only", pendingRequest: false }
        : scope,
    );
    return {
      ...agent,
      statusBadge: undefined,
      summary: summarizeAgentScopes(agent, scopes, undefined),
      lastActive: "Now",
      scopes,
    };
  });
}

function formatSourceSummary<K extends ConfiguredSourceId>(
  id: K,
  config: SourceConfigMap[K],
): string {
  switch (id) {
    case "mail": {
      const cfg = config as SourceConfigMap["mail"];
      const count = Number(cfg.workEnabled) + Number(cfg.personalEnabled);
      return `${countLabel(count, "account")} · ${cfg.silenceBanners ? "Quiet mode on" : "Alerts on"}`;
    }
    case "teams": {
      const ch = (config as SourceConfigMap["teams"]).channels;
      return `Tidewell · ${countLabel(Number(ch.launch) + Number(ch.arch) + Number(ch.crit) + Number(ch.ops), "channel")}`;
    }
    case "calendar": {
      const cals = (config as SourceConfigMap["calendar"]).cals;
      return countLabel(Number(cals.work) + Number(cals.personal) + Number(cals.teams), "calendar");
    }
    case "notes": {
      const f = (config as SourceConfigMap["notes"]).folders;
      return countLabel(Number(f.work) + Number(f.meetings) + Number(f.personal), "folder");
    }
    case "reminders": {
      const l = (config as SourceConfigMap["reminders"]).lists;
      return countLabel(Number(l.work) + Number(l.followups) + Number(l.personal), "list");
    }
    case "slack": {
      const c = (config as SourceConfigMap["slack"]).channels;
      return `Acme Studio · ${countLabel(Number(c.engineering) + Number(c.design) + Number(c.general), "channel")}`;
    }
  }
}

function buildConnectedAgent(
  id: string,
  clientLabel: string,
  scopes: { readonly mail: boolean; readonly teams: boolean; readonly calendar: boolean },
): AgentConnection {
  const enabledCount = Number(scopes.mail) + Number(scopes.teams) + Number(scopes.calendar);
  return {
    id,
    name: `${clientLabel} workspace`,
    client: clientLabel,
    summary: `${clientLabel} · ${countLabel(enabledCount, "source")}`,
    lastActive: "Just now",
    approvedDate: "Approved with Touch ID · Today",
    can: "Read enabled local sources and prepare draft replies for your review",
    cannot: "Send messages on its own, change calendar events, or read private accounts",
    scopes: [
      {
        id: `${id}-m`,
        primary: "dirk@tidewell.co",
        sourceKind: "Work mail",
        accessLabel: "Read & draft",
        enabled: scopes.mail,
      },
      {
        id: `${id}-t`,
        primary: "Tidewell",
        sourceKind: "Teams",
        accessLabel: "Read only",
        enabled: scopes.teams,
      },
      {
        id: `${id}-c`,
        primary: "Work",
        sourceKind: "Calendar",
        accessLabel: "Read only",
        enabled: scopes.calendar,
      },
      {
        id: `${id}-p`,
        primary: "dirk@stoffberg.dev",
        sourceKind: "Personal mail",
        accessLabel: "Private",
        enabled: false,
        privateLocked: true,
      },
    ],
    activity: [],
  };
}

export function useAgentsAndSourcesState() {
  const [agents, setAgents] = useState<ReadonlyArray<AgentConnection>>(INITIAL_AGENTS);
  const [selectedAgentId, setSelectedAgentId] = useState("inbox-assistant");
  const [sources, setSources] = useState<ReadonlyArray<SourceStatusSummary>>(INITIAL_SOURCES);
  const [sourceConfigs, setSourceConfigs] = useState<SourceConfigMap>(INITIAL_SOURCE_CONFIGS);
  const nextAgentId = useRef(0);

  const saveSourceConfig = <K extends ConfiguredSourceId>(id: K, config: SourceConfigMap[K]) => {
    setSourceConfigs((prev) => ({ ...prev, [id]: config }));
    setSources((prev) =>
      prev.map((src) =>
        src.id !== id
          ? src
          : { ...src, configured: true, summary: formatSourceSummary(id, config) },
      ),
    );
    toast("Source settings saved");
  };

  return {
    agents,
    selectedAgentId,
    setSelectedAgentId,
    toggleAgentScope: (aId: string, sId: string) => setAgents((p) => updateScopeList(p, aId, sId)),
    setAgentRevoked: (aId: string, revoked: boolean) => {
      setAgents((p) => p.map((a) => (a.id !== aId ? a : { ...a, revoked })));
      toast(revoked ? "Agent access revoked" : "Agent access restored");
    },
    approveResearchCalendar: () => {
      setAgents(approveResearchInList);
      toast("Approved Work calendar for Research");
    },
    connectAgent: (
      clientLabel: string,
      scopes: { readonly mail: boolean; readonly teams: boolean; readonly calendar: boolean },
    ) => {
      nextAgentId.current += 1;
      const next = buildConnectedAgent(`agent-${String(nextAgentId.current)}`, clientLabel, scopes);
      setAgents((prev) => [next, ...prev]);
      setSelectedAgentId(next.id);
      toast(`Connected ${clientLabel} with Touch ID`);
    },
    sources,
    sourceConfigs,
    saveSourceConfig,
  };
}
