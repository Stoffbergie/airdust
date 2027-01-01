import type { AgentConnectResult } from "@airdust/contracts";

import { useCopied } from "../../ui/behaviour/useCopied.ts";
import { ActionButton } from "../../ui/controls/action-button.tsx";
import type { AgentConnection } from "../../workspace/workspaceTypes.ts";
import { buildAssistantSetup } from "./agentSetup.ts";

interface AgentSetupCardProps {
  readonly agent: AgentConnection;
  readonly connection: AgentConnectResult;
  readonly onDone: () => void;
}

/** Shows the one-time setup for a new connection until the user is done with it. */
export function AgentSetupCard({ agent, connection, onDone }: AgentSetupCardProps) {
  const setup = buildAssistantSetup(agent, connection);
  const { copy, resultLabel } = useCopied(setup.snippet);

  return (
    <section aria-label="Finish setup" className="mb-[26px] rounded-[14px] bg-ink/4 p-5">
      <h3 className="text-[14.5px] leading-5 font-semibold text-ink">Finish in {agent.client}</h3>
      <p className="mt-1 max-w-[680px] text-[13.5px] leading-5 text-ink-muted">
        {setup.instruction} It holds the access token, which is only shown now.
      </p>
      <pre className="mt-3.5 rounded-[10px] bg-soft px-3.5 py-3 font-mono text-[12px] leading-[18px] break-all whitespace-pre-wrap text-ink select-text">
        {setup.snippet}
      </pre>
      <div className="mt-3.5 flex items-center justify-end gap-1.5">
        <ActionButton tone="ghost" onClick={onDone}>
          Done
        </ActionButton>
        <ActionButton onClick={() => void copy()}>
          <span role="status">{resultLabel ?? "Copy"}</span>
        </ActionButton>
      </div>
    </section>
  );
}
