import { toast } from "@ui-sdk/react/toast";
import { Check, Copy, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";

import type { AccountSummary } from "../lib/workspaceTypes.ts";
import { AgentAccountList } from "./AgentAccountList.tsx";
import { SourceSetupShell } from "./SourceSetupShell.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

interface ConnectAgentPanelProps {
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly showSteps?: boolean | undefined;
  readonly onBack: () => void;
  readonly onSkip: () => void;
  readonly onApprove: (clientLabel: string, accountIds: ReadonlyArray<string>) => void;
}

type AgentClientId = "claude" | "codex" | "other";

const CLIENT_TABS: ReadonlyArray<{ readonly value: AgentClientId; readonly label: string }> = [
  { value: "claude", label: "Claude Desktop" },
  { value: "codex", label: "Codex" },
  { value: "other", label: "Another assistant" },
];

const CLIENT_CONFIG: Record<
  AgentClientId,
  {
    readonly label: string;
    readonly title: string;
    readonly subtitle: string;
    readonly snippet: string;
  }
> = {
  claude: {
    label: "Claude Desktop",
    title: "Connect manually",
    subtitle: "Paste this MCP entry into Claude Desktop when you're ready",
    snippet: '{"mcpServers":{"airdust":{"command":"airdust","args":["mcp"]}}}',
  },
  codex: {
    label: "Codex",
    title: "Connect Codex",
    subtitle: "Add the local MCP server entry to your Codex config",
    snippet: "codex mcp add airdust -- airdust mcp",
  },
  other: {
    label: "Local MCP",
    title: "Local stdio MCP command",
    subtitle: "Run airdust mcp from any local MCP-compatible assistant",
    snippet: "airdust mcp",
  },
};

function ClientConnectionCard({ client }: { readonly client: AgentClientId }) {
  const [copiedClient, setCopiedClient] = useState<AgentClientId | null>(null);
  const cfg = CLIENT_CONFIG[client];
  const isCopied = copiedClient === client;

  useEffect(() => {
    if (copiedClient === null) {
      return;
    }
    const timer = window.setTimeout(() => setCopiedClient(null), 1800);
    return () => window.clearTimeout(timer);
  }, [copiedClient]);

  const handleCopy = async () => {
    try {
      if (navigator.clipboard === undefined) {
        throw new Error("Clipboard unavailable");
      }
      await navigator.clipboard.writeText(cfg.snippet);
      setCopiedClient(client);
      toast("Copied MCP config");
    } catch {
      toast("Unable to access clipboard");
    }
  };

  return (
    <div className="mb-3.5 flex items-center justify-between gap-3.5 rounded-[10px] border border-hairline bg-surface-subtle px-3.5 py-2.5">
      <div className="min-w-0">
        <div className="text-[12.5px] font-semibold text-ink">{cfg.title}</div>
        <div className="mt-0.5 text-[12px] text-ink-muted">{cfg.subtitle}</div>
      </div>
      <ActionButton tone="secondary" size="sm" onClick={() => void handleCopy()}>
        {isCopied ? (
          <>
            <Check size={12.5} strokeWidth={2.4} className="text-ok" />
            <span className="text-ok">Copied</span>
          </>
        ) : (
          <>
            <Copy size={12.5} strokeWidth={1.9} />
            <span>Copy config</span>
          </>
        )}
      </ActionButton>
    </div>
  );
}

export function ConnectAgentPanel({
  accounts,
  showSteps = true,
  onBack,
  onSkip,
  onApprove,
}: ConnectAgentPanelProps) {
  const [client, setClient] = useState<AgentClientId>("claude");
  const [selectedIds, setSelectedIds] = useState<ReadonlyArray<string>>([]);

  const changeAccount = (accountId: string, enabled: boolean) => {
    setSelectedIds((prev) => {
      const others = prev.filter((id) => id !== accountId);
      return enabled ? [...others, accountId] : others;
    });
  };

  return (
    <SourceSetupShell
      stepIndex={showSteps ? 5 : undefined}
      onClose={showSteps ? undefined : onSkip}
    >
      <h1 className="text-[22px] leading-[28px] font-[650] tracking-[-0.025em] text-ink">
        Connect an agent
      </h1>
      <p className="mt-1.5 mb-4 text-[13.5px] leading-5 text-ink-secondary">
        Airdust has no built-in AI. Plug in Claude Desktop, Codex, or another local assistant and
        choose which accounts it can read.
      </p>
      <div
        role="tablist"
        aria-label="Assistant client"
        className="mb-3.5 grid grid-cols-3 gap-1.5 rounded-[9px] bg-[var(--composer-seg-track)] p-1"
      >
        {CLIENT_TABS.map((tab) => {
          const active = client === tab.value;
          return (
            <button
              key={tab.value}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setClient(tab.value)}
              className={`inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-[7px] px-2.5 py-1.5 text-[12.5px] font-medium transition-colors ${
                active
                  ? "bg-[var(--composer-seg-active)] text-ink shadow-[var(--shadow-chip)]"
                  : "text-ink-muted hover:text-ink"
              }`}
            >
              <SourceBrandIcon kind={tab.value} size={15} />
              <span className="truncate">{tab.label}</span>
            </button>
          );
        })}
      </div>
      <ClientConnectionCard client={client} />
      <div className="max-h-[260px] overflow-y-auto rounded-[12px] border border-hairline bg-surface-subtle px-4">
        <AgentAccountList accounts={accounts} allowedIds={selectedIds} onChange={changeAccount} />
      </div>
      <div className="mt-6 flex items-center justify-between">
        <div className="inline-flex items-center gap-2">
          {showSteps && (
            <ActionButton tone="secondary" size="lg" onClick={onBack}>
              Back
            </ActionButton>
          )}
          <ActionButton tone="secondary" size="lg" onClick={onSkip}>
            Cancel
          </ActionButton>
        </div>
        <ActionButton
          tone="primary"
          size="lg"
          onClick={() => onApprove(CLIENT_CONFIG[client].label, selectedIds)}
        >
          <ShieldCheck size={15} strokeWidth={2} />
          <span>Connect agent</span>
        </ActionButton>
      </div>
    </SourceSetupShell>
  );
}
