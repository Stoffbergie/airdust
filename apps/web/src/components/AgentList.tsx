import { Listbox, ListboxItem } from "@ui-sdk/react/listbox";

import type { AccountGroup } from "../lib/accountGroups.ts";
import { describeAccess, findClientLogo } from "../lib/agentAccess.ts";
import { formatPastTime } from "../lib/pastTime.ts";
import { useSingleKeyShortcuts } from "../lib/useSingleKeyShortcuts.ts";
import type { AgentConnection } from "../lib/workspaceTypes.ts";
import { ListHeaderBar } from "./ListHeaderBar.tsx";
import { HoverGlide } from "./ui/hover-glide.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

function AgentRow({ agent, access }: { readonly agent: AgentConnection; readonly access: string }) {
  return (
    <ListboxItem
      value={agent.id}
      className="airdust-row flex h-[52px] w-full shrink-0 cursor-pointer items-center gap-2.5 rounded-[8px] px-2.5 text-left -outline-offset-2 data-[selected]:bg-surface-selected data-[selected]:outline-none"
    >
      <span className="flex w-7 shrink-0 justify-center">
        <SourceBrandIcon kind={findClientLogo(agent.client)} size={22} />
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

/** The connected agents, with the accounts each can read. */
export function AgentList(props: {
  readonly agents: ReadonlyArray<AgentConnection>;
  readonly groups: ReadonlyArray<AccountGroup>;
  readonly openId: string | undefined;
  readonly shortcutsDisabled: boolean;
  readonly canConnect: boolean;
  readonly onOpen: (agentId: string) => void;
  readonly onConnect: () => void;
  readonly onOpenSearch: () => void;
}) {
  const { agents, onOpen } = props;
  const openIndex = agents.findIndex(({ id }) => id === props.openId);
  const step = (distance: number) => {
    const next = agents[openIndex + distance];
    return next === undefined ? undefined : () => onOpen(next.id);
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
        {agents.map((agent) => (
          <AgentRow key={agent.id} agent={agent} access={describeAccess(agent, props.groups)} />
        ))}
      </Listbox>
      {props.canConnect && (
        <button
          type="button"
          onClick={props.onConnect}
          className="airdust-press mx-2.5 mt-2 mb-3 h-[34px] shrink-0 cursor-pointer rounded-full border border-hairline-strong text-[13.5px] font-semibold text-ink hover:bg-surface-hover"
        >
          Connect agent
        </button>
      )}
    </section>
  );
}
