import { Fingerprint } from "lucide-react";
import { useState } from "react";

import { SourceSetupShell } from "./SourceSetupShell.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

interface ConnectAgentPanelProps {
  readonly showSteps?: boolean | undefined;
  readonly onBack: () => void;
  readonly onFinish: () => void;
}

const CLIENT_TABS = [
  { id: "claude" as const, label: "Claude Desktop" },
  { id: "codex" as const, label: "Codex" },
  { id: "other" as const, label: "Another assistant" },
];

const AGENT_ROWS = [
  { id: "mail" as const, primary: "dirk@tidewell.co", kind: "Work mail", access: "Read & draft" },
  { id: "teams" as const, primary: "Tidewell", kind: "Teams", access: "Read only" },
  { id: "calendar" as const, primary: "Work", kind: "Calendar", access: "Read only" },
];

function ClientConnectionBanner({ client }: { readonly client: "claude" | "codex" | "other" }) {
  return (
    <div className="mb-3.5 flex items-center justify-between gap-3.5 rounded-[10px] bg-surface-sunk px-3.5 py-2.5 text-[12.5px] text-ink-secondary">
      {client === "claude" && (
        <>
          <span>Adds Airdust to Claude Desktop automatically on approval</span>
          <span className="shrink-0 font-semibold text-ok">Detected</span>
        </>
      )}
      {client === "codex" && (
        <>
          <span>Adds local Airdust tool to Codex automatically on approval</span>
          <span className="shrink-0 font-semibold text-ok">Detected</span>
        </>
      )}
      {client === "other" && (
        <>
          <span>
            Connect any local assistant using{" "}
            <code className="font-mono text-[12px] text-ink">airdust mcp</code>
          </span>
          <span className="shrink-0 font-semibold text-accent-deep">Local command</span>
        </>
      )}
    </div>
  );
}

export function ConnectAgentPanel({ showSteps = true, onBack, onFinish }: ConnectAgentPanelProps) {
  const [client, setClient] = useState<"claude" | "codex" | "other">("claude");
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
        choose which accounts it can read.
      </p>

      <div className="mb-3.5 inline-flex self-start rounded-[9px] bg-surface-sunk p-[3px]">
        {CLIENT_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setClient(tab.id)}
            className={`cursor-pointer rounded-[7px] px-3 py-1 text-[12.5px] ${
              client === tab.id
                ? "bg-[var(--sheet-canvas)] font-semibold text-ink shadow-[0_1px_2px_rgba(22,24,29,0.08)]"
                : "font-medium text-ink-secondary"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <ClientConnectionBanner client={client} />

      <div className="overflow-hidden rounded-[12px] border border-hairline-strong bg-surface-subtle">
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
                  scopes[row.id] && row.id === "mail" ? "text-accent-deep" : "text-ink-muted"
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
          <span className="inline-flex items-baseline gap-2">
            <span className="text-[14px] font-medium text-ink-muted">dirk@stoffberg.dev</span>
            <span className="text-[12.5px] text-ink-muted">Personal mail</span>
          </span>
          <span className="text-[12px] font-medium text-ink-muted">Private</span>
        </div>
      </div>

      <div className="mt-auto flex items-center justify-between pt-6">
        <div className="inline-flex items-center gap-3.5">
          <button
            type="button"
            onClick={onBack}
            className="airdust-press h-[38px] cursor-pointer rounded-[9px] border border-hairline-strong bg-[var(--sheet-canvas)] px-3.5 text-[13.5px] font-medium text-ink"
          >
            Back
          </button>
          <button
            type="button"
            onClick={onFinish}
            className="cursor-pointer text-[13px] font-medium text-ink-secondary hover:text-ink"
          >
            Skip for now
          </button>
        </div>
        <button
          type="button"
          onClick={onFinish}
          className="airdust-press inline-flex h-[38px] cursor-pointer items-center gap-2 rounded-[9px] bg-accent px-4 text-[13.5px] font-semibold text-white hover:bg-accent-deep"
        >
          <Fingerprint size={15} strokeWidth={2} />
          <span>Approve with Touch ID</span>
        </button>
      </div>
    </SourceSetupShell>
  );
}
