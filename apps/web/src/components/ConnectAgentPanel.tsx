import { toast } from "@ui-sdk/react/toast";
import { Check, Copy, Fingerprint } from "lucide-react";
import { useEffect, useState } from "react";

import { SourceSetupShell } from "./SourceSetupShell.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { SegmentedTabs } from "./ui/segmented-tabs.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

interface ConnectAgentPanelProps {
  readonly showSteps?: boolean | undefined;
  readonly onBack: () => void;
  readonly onSkip: () => void;
  readonly onApprove: (
    clientLabel: string,
    scopes: { readonly mail: boolean; readonly teams: boolean; readonly calendar: boolean },
  ) => void;
}

type AgentClientId = "claude" | "codex" | "other";

const CLIENT_TABS: ReadonlyArray<{ readonly value: AgentClientId; readonly label: string }> = [
  { value: "claude", label: "Claude Desktop" },
  { value: "codex", label: "Codex" },
  { value: "other", label: "Another assistant" },
];

const AGENT_ROWS = [
  { id: "mail" as const, primary: "dirk@tidewell.co", kind: "Work mail", access: "Read & draft" },
  { id: "teams" as const, primary: "Tidewell", kind: "Teams", access: "Read only" },
  { id: "calendar" as const, primary: "Work", kind: "Calendar", access: "Read only" },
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
  showSteps = true,
  onBack,
  onSkip,
  onApprove,
}: ConnectAgentPanelProps) {
  const [client, setClient] = useState<AgentClientId>("claude");
  const [scopes, setScopes] = useState({ mail: true, teams: true, calendar: true });

  const toggle = (key: keyof typeof scopes) => {
    setScopes((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <SourceSetupShell stepIndex={showSteps ? 4 : undefined}>
      <h1 className="text-[24px] leading-[30px] font-semibold tracking-[-0.025em] text-ink">
        Connect an agent (optional)
      </h1>
      <p className="mt-1.5 mb-4 text-[13.5px] leading-5 text-ink-secondary">
        Airdust has no built-in AI. Plug in Claude Desktop, Codex, or another local assistant and
        choose which accounts it can touch.
      </p>

      <div className="mb-3.5">
        <SegmentedTabs
          value={client}
          onChange={setClient}
          options={CLIENT_TABS}
          ariaLabel="Assistant client"
        />
      </div>

      <ClientConnectionCard client={client} />

      <div className="overflow-hidden rounded-[12px] border border-hairline bg-surface-subtle">
        {AGENT_ROWS.map((row) => (
          <div
            key={row.id}
            className="flex items-center justify-between border-b border-hairline px-4 py-3"
          >
            <span className="inline-flex items-baseline gap-2">
              <span className="text-[14px] font-semibold text-ink">{row.primary}</span>
              <span className="text-[12.5px] text-ink-muted">{row.kind}</span>
            </span>
            <div className="inline-flex items-center gap-3">
              <span
                className={`text-[12px] font-medium ${
                  scopes[row.id] && row.id === "mail" ? "text-ink" : "text-ink-muted"
                }`}
              >
                {scopes[row.id] ? row.access : "Off"}
              </span>
              <ToggleSwitch
                checked={scopes[row.id]}
                onChange={() => toggle(row.id)}
                label={row.primary}
              />
            </div>
          </div>
        ))}
        <div className="flex items-center justify-between bg-surface-sunk/60 px-4 py-3">
          <div>
            <span className="inline-flex items-baseline gap-2">
              <span className="text-[14px] font-medium text-ink-muted">dirk@stoffberg.dev</span>
              <span className="text-[12.5px] text-ink-muted">Personal mail</span>
            </span>
            <div className="text-[11.5px] text-ink-muted">
              Excluded automatically because it's labeled Personal
            </div>
          </div>
          <span className="text-[12px] font-medium text-ink-muted">Off by default</span>
        </div>
      </div>

      <div className="mt-auto flex items-center justify-between pt-6">
        <div className="inline-flex items-center gap-3.5">
          <ActionButton tone="secondary" size="lg" onClick={onBack}>
            Back
          </ActionButton>
          <ActionButton tone="ghost" size="md" onClick={onSkip}>
            Skip for now
          </ActionButton>
        </div>
        <ActionButton
          tone="primary"
          size="lg"
          onClick={() => onApprove(CLIENT_CONFIG[client].label, scopes)}
        >
          <Fingerprint size={15} strokeWidth={2} />
          <span>Approve with Touch ID</span>
        </ActionButton>
      </div>
    </SourceSetupShell>
  );
}
