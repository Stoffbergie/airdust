import { toast } from "@ui-sdk/react/toast";
import { Copy } from "lucide-react";

import type { AgentConnectResult } from "@airdust/contracts";

import { buildAssistantSetup } from "../lib/agentSetup.ts";
import type { AgentConnection } from "../lib/workspaceTypes.ts";
import { ActionButton } from "./ui/action-button.tsx";

interface AgentSetupCardProps {
  readonly agent: AgentConnection;
  readonly connection: AgentConnectResult;
  readonly onDone: () => void;
}

/** Shows the one-time setup for a new connection until the user is done with it. */
export function AgentSetupCard({ agent, connection, onDone }: AgentSetupCardProps) {
  const setup = buildAssistantSetup(agent, connection);

  const copySetup = async () => {
    try {
      await navigator.clipboard.writeText(setup.snippet);
      toast("Copied");
    } catch {
      toast("Could not copy. Select the text instead.");
    }
  };

  return (
    <section
      aria-label="Finish setup"
      className="max-h-[50vh] shrink-0 overflow-y-auto border-b border-hairline bg-surface-subtle px-10 py-5"
    >
      <div className="mx-auto max-w-[740px]">
        <h3 className="text-[14px] font-semibold text-ink">Finish in {agent.client}</h3>
        <p className="mt-1 text-[13px] leading-5 text-ink-secondary">
          {setup.instruction} It holds the access token, which is only shown now.
        </p>
        <pre className="mt-3 rounded-[8px] border border-hairline bg-[var(--sheet-canvas)] px-3 py-2.5 font-mono text-[11.5px] leading-[18px] break-all whitespace-pre-wrap text-ink select-text">
          {setup.snippet}
        </pre>
        <div className="mt-3 flex items-center justify-end gap-2">
          <ActionButton tone="secondary" size="sm" onClick={onDone}>
            Done
          </ActionButton>
          <ActionButton tone="primary" size="sm" onClick={() => void copySetup()}>
            <Copy size={12.5} strokeWidth={1.9} />
            <span>Copy</span>
          </ActionButton>
        </div>
      </div>
    </section>
  );
}
