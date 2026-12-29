import { Listbox, ListboxGroup, ListboxGroupLabel, ListboxItem } from "@ui-sdk/react/listbox";
import { Plug } from "lucide-react";

import type { RequestGroup, WaitingRequest } from "../lib/accessRequests.ts";
import type { AccountGroup } from "../lib/accountGroups.ts";
import { describeAccess } from "../lib/agentAccess.ts";
import { formatPastTime } from "../lib/pastTime.ts";
import { useSingleKeyShortcuts } from "../lib/useSingleKeyShortcuts.ts";
import type { AgentConnection } from "../lib/workspaceTypes.ts";
import { ListHeaderBar } from "./ListHeaderBar.tsx";
import { AgentMark } from "./ui/agent-mark.tsx";
import { AgentTile } from "./ui/agent-tile.tsx";
import { HoverGlide } from "./ui/hover-glide.tsx";

function AgentRow({ agent, access }: { readonly agent: AgentConnection; readonly access: string }) {
  return (
    <ListboxItem
      value={agent.id}
      className="airdust-row flex h-[52px] w-full shrink-0 cursor-pointer items-center gap-2.5 rounded-[8px] px-2.5 text-left -outline-offset-2 data-[selected]:bg-surface-selected data-[selected]:outline-none"
    >
      <span className="flex w-7 shrink-0 justify-center">
        <AgentMark agent={agent} size={28} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span
            className={`truncate text-[13.5px] leading-[18px] font-medium ${agent.revoked ? "text-ink-muted" : "text-ink"}`}
          >
            {agent.name}
          </span>
          {agent.lastActive !== undefined && (
            <span className="shrink-0 text-[11.5px] text-ink-muted tabular-nums">
              {formatPastTime(agent.lastActive)}
            </span>
          )}
        </span>
        <span className="mt-0.5 block truncate text-[12.5px] leading-[17px] text-ink-muted">
          {access}
        </span>
      </span>
    </ListboxItem>
  );
}

function RequestMark({ waiting: { request, agent } }: { readonly waiting: WaitingRequest }) {
  if (agent !== undefined) return <AgentMark agent={agent} size={28} />;
  if (request.icon !== undefined) return <AgentTile icon={request.icon} size={28} />;
  return <Plug size={19} strokeWidth={1.85} aria-hidden="true" />;
}

const NAMES = new Intl.ListFormat("en-GB");

function describeGroup([first, ...others]: RequestGroup): string {
  if (others.length > 0) return `${String(others.length + 1)} agents want to connect`;
  return first.agent === undefined ? "Wants to connect" : "Wants more access";
}

function RequestRow({ group }: { readonly group: RequestGroup }) {
  const [first] = group;
  return (
    <ListboxItem
      value={first.request.id}
      className="flex h-[62px] w-full shrink-0 cursor-pointer items-center gap-2.5 rounded-[8px] bg-[color-mix(in_oklab,var(--flag)_9%,transparent)] px-2.5 text-left text-ink -outline-offset-2 hover:bg-[color-mix(in_oklab,var(--flag)_13%,transparent)] data-[selected]:bg-[color-mix(in_oklab,var(--flag)_18%,transparent)] data-[selected]:outline-none"
    >
      <span className="flex w-7 shrink-0 justify-center">
        <RequestMark waiting={first} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] leading-[18px] font-semibold">
          {NAMES.format(group.map(({ request }) => request.name))}
        </span>
        <span className="mt-0.5 block truncate text-[13px] leading-[18px]">
          {describeGroup(group)}
        </span>
      </span>
      <span className="shrink-0 text-[12.5px] font-semibold text-ink">Review</span>
    </ListboxItem>
  );
}

function RequestList({ requests }: { readonly requests: ReadonlyArray<RequestGroup> }) {
  return (
    <ListboxGroup className="mb-[18px] flex flex-col gap-1">
      <ListboxGroupLabel className="flex h-[26px] items-center gap-[7px] px-2.5 text-[12.5px] font-semibold text-ink select-none">
        <span className="h-[7px] w-[7px] shrink-0 rounded-full bg-flag" aria-hidden="true" />
        Waiting for you
      </ListboxGroupLabel>
      {requests.map((group) => (
        <RequestRow key={group[0].request.groupId} group={group} />
      ))}
    </ListboxGroup>
  );
}

/** What agents ask for, and the connected ones with the accounts each can read. */
export function AgentList(props: {
  readonly agents: ReadonlyArray<AgentConnection>;
  readonly requests: ReadonlyArray<RequestGroup>;
  readonly groups: ReadonlyArray<AccountGroup>;
  readonly openId: string | undefined;
  readonly shortcutsDisabled: boolean;
  readonly canConnect: boolean;
  readonly onOpen: (agentId: string) => void;
  readonly onConnect: () => void;
  readonly onOpenSearch: () => void;
}) {
  const { agents, requests, onOpen } = props;
  const ids = [...requests.map(([first]) => first.request.id), ...agents.map(({ id }) => id)];
  const openIndex = ids.findIndex((id) => id === props.openId);
  const step = (distance: number) => {
    const next = ids[openIndex + distance];
    return next === undefined ? undefined : () => onOpen(next);
  };
  useSingleKeyShortcuts(!props.shortcutsDisabled, {
    j: step(1),
    arrowdown: step(1),
    k: step(-1),
    arrowup: step(-1),
  });
  return (
    <section className="airdust-sheet-list flex min-w-0 flex-col overflow-hidden">
      <ListHeaderBar title="Agents" showCompose={false} onOpenSearch={props.onOpenSearch} />
      <Listbox
        aria-label="Agents"
        activation="automatic"
        value={props.openId ?? null}
        onValueChange={(id) => {
          if (id !== null) onOpen(id);
        }}
        className="relative isolate flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-2 outline-none select-none"
      >
        <HoverGlide rows=".airdust-row" className="rounded-[8px] bg-surface-hover" />
        {requests.length > 0 && <RequestList requests={requests} />}
        {agents.length > 0 && (
          <ListboxGroup className="flex flex-col gap-0.5">
            {requests.length > 0 && (
              <ListboxGroupLabel className="flex h-[26px] items-center px-2.5 text-[12.5px] font-medium text-ink-muted select-none">
                Connected
              </ListboxGroupLabel>
            )}
            {agents.map((agent) => (
              <AgentRow key={agent.id} agent={agent} access={describeAccess(agent, props.groups)} />
            ))}
          </ListboxGroup>
        )}
      </Listbox>
      {props.canConnect && (
        <button
          type="button"
          onClick={props.onConnect}
          className="airdust-press mx-2.5 mt-2 mb-3 h-[34px] shrink-0 cursor-pointer rounded-full bg-soft text-[13.5px] font-semibold text-ink hover:bg-soft-strong"
        >
          Connect agent
        </button>
      )}
    </section>
  );
}
