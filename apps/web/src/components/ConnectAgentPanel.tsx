import { toast } from "@ui-sdk/react/toast";
import { Check, Copy, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";

import type { AccountSummary } from "../lib/workspaceTypes.ts";
import { SourceSetupShell } from "./SourceSetupShell.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

interface ConnectAgentPanelProps {
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly showSteps?: boolean | undefined;
  readonly onUnlockPersonalAccount: (accountId: string) => void;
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

const UUID_LIKE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function formatAgentAccountLabels(acc: AccountSummary): {
  readonly primary: string;
  readonly secondary: string | undefined;
} {
  const cleanLabel = acc.label.trim();
  const cleanDisplay = acc.displayName.trim();
  const cleanAddress = acc.address.trim();
  const safeAddress = UUID_LIKE_RE.test(cleanAddress) ? "" : cleanAddress;
  const primary = cleanLabel || cleanDisplay || safeAddress || "Account";
  if (acc.source === "calendar") {
    const secondary =
      cleanDisplay.length > 0 && cleanDisplay.toLowerCase() !== primary.toLowerCase()
        ? cleanDisplay
        : "Calendar";
    return { primary, secondary };
  }
  const secondary =
    safeAddress.includes("@") && safeAddress.toLowerCase() !== primary.toLowerCase()
      ? safeAddress
      : undefined;
  return { primary, secondary };
}

function ConnectAccountListCard(props: {
  readonly workAccounts: ReadonlyArray<AccountSummary>;
  readonly personalAccounts: ReadonlyArray<AccountSummary>;
  readonly selectedIds: ReadonlySet<string>;
  readonly onToggle: (id: string) => void;
  readonly onUnlockPersonal: (id: string) => void;
}) {
  if (props.workAccounts.length === 0 && props.personalAccounts.length === 0) {
    return (
      <div className="overflow-hidden rounded-[12px] border border-hairline bg-surface-subtle px-4 py-4 text-[13px] text-ink-muted">
        No enabled accounts configured yet. Connecting now grants zero account access until you
        enable scopes in Agents.
      </div>
    );
  }
  return (
    <div className="max-h-[210px] overflow-y-auto rounded-[12px] border border-hairline bg-surface-subtle">
      {props.workAccounts.map((acc) => {
        const checked = props.selectedIds.has(acc.id);
        const accessLabel = acc.source === "mail" ? "Read & draft" : "Read only";
        const { primary, secondary } = formatAgentAccountLabels(acc);
        return (
          <div
            key={acc.id}
            className="flex items-center justify-between gap-3 border-b border-hairline px-4 py-3 last:border-b-0"
          >
            <span className="inline-flex min-w-0 items-baseline gap-2">
              <span className="truncate text-[14px] font-semibold text-ink">{primary}</span>
              {secondary !== undefined && (
                <span className="shrink-0 truncate text-[12.5px] text-ink-muted">{secondary}</span>
              )}
            </span>
            <div className="inline-flex shrink-0 items-center gap-3">
              <span
                className={`text-[12px] font-medium ${
                  checked && acc.source === "mail" ? "text-ink" : "text-ink-muted"
                }`}
              >
                {checked ? accessLabel : "Off"}
              </span>
              <ToggleSwitch
                checked={checked}
                onChange={() => props.onToggle(acc.id)}
                label={primary}
              />
            </div>
          </div>
        );
      })}
      {props.personalAccounts.map((acc) => {
        const { primary } = formatAgentAccountLabels(acc);
        return (
          <div
            key={acc.id}
            className="flex items-center justify-between gap-3 border-t border-hairline bg-surface-sunk/60 px-4 py-3"
          >
            <div className="min-w-0">
              <span className="inline-flex max-w-full items-baseline gap-2">
                <span className="truncate text-[14px] font-medium text-ink-muted">{primary}</span>
                <span className="shrink-0 text-[12.5px] text-ink-muted">Private</span>
              </span>
              <div className="text-[11.5px] text-ink-muted">
                Protected by default · Unlock with Touch ID to allow agents
              </div>
            </div>
            <ActionButton tone="secondary" size="sm" onClick={() => props.onUnlockPersonal(acc.id)}>
              Allow…
            </ActionButton>
          </div>
        );
      })}
    </div>
  );
}

export function ConnectAgentPanel({
  accounts,
  showSteps = true,
  onUnlockPersonalAccount,
  onBack,
  onSkip,
  onApprove,
}: ConnectAgentPanelProps) {
  const [client, setClient] = useState<AgentClientId>("claude");
  const enabledAccounts = accounts.filter((a) => a.enabled);
  const workAccounts = enabledAccounts.filter((a) => !a.isPersonal);
  const personalAccounts = enabledAccounts.filter((a) => a.isPersonal);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());

  const toggleAccount = (accountId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(accountId)) next.delete(accountId);
      else next.add(accountId);
      return next;
    });
  };

  const handleApprove = () => {
    const accountIds = workAccounts.filter((a) => selectedIds.has(a.id)).map((a) => a.id);
    onApprove(CLIENT_CONFIG[client].label, accountIds);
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
        choose which accounts it can touch.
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
      <ConnectAccountListCard
        workAccounts={workAccounts}
        personalAccounts={personalAccounts}
        selectedIds={selectedIds}
        onToggle={toggleAccount}
        onUnlockPersonal={onUnlockPersonalAccount}
      />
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
        <ActionButton tone="primary" size="lg" onClick={handleApprove}>
          <ShieldCheck size={15} strokeWidth={2} />
          <span>Connect agent</span>
        </ActionButton>
      </div>
    </SourceSetupShell>
  );
}
