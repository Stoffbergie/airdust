import { Briefcase, CalendarDays, ShieldCheck } from "lucide-react";

import type { AgentConnection } from "../lib/workspaceTypes.ts";
import { ActionButton } from "./ui/action-button.tsx";
import { OverlayShell } from "./ui/overlay-shell.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

function ApproveScopeIcon({ accountId }: { readonly accountId: string }) {
  if (accountId.startsWith("teams:")) {
    return <SourceBrandIcon kind="teams" size={16} />;
  }
  if (accountId.startsWith("calendar:")) {
    return <CalendarDays size={15} strokeWidth={1.85} className="shrink-0 text-ink-muted" />;
  }
  return <Briefcase size={15} strokeWidth={1.85} className="shrink-0 text-ink-muted" />;
}

interface ApproveAgentModalProps {
  readonly agent?: AgentConnection | undefined;
  readonly onApprove: (agentId: string) => Promise<boolean>;
  readonly onClose: () => void;
}

export function ApproveAgentModal({ agent, onApprove, onClose }: ApproveAgentModalProps) {
  if (agent === undefined) {
    return null;
  }
  const pendingScope = agent.scopes.find((sc) => sc.pendingRequest === true);
  const existingScopes = agent.scopes.filter(
    (sc) => sc.enabled && !sc.pendingRequest && !sc.privateLocked,
  );
  const targetLabel = pendingScope?.primary ?? "requested source";
  const targetKind = pendingScope?.sourceKind ?? "Source";

  return (
    <OverlayShell onClose={onClose} title="Approve agent access" widthClass="w-[520px]">
      <div className="px-7 pt-6 pb-4">
        <div className="mb-1.5 text-[12.5px] font-medium text-ink-muted">
          {agent.name} · {agent.client}
        </div>
        <h1 className="text-[21px] leading-[27px] font-[650] tracking-[-0.02em] text-ink">
          Allow {agent.name} to access {targetLabel}?
        </h1>
        <p className="mt-1.5 mb-5 text-[13.5px] leading-5 text-ink-secondary">
          Grants {pendingScope?.accessLabel.toLowerCase() ?? "read-only"} access to {targetLabel} (
          {targetKind}). You can revoke this scope anytime in Agents.
        </p>

        <div className="border-t border-hairline">
          {pendingScope !== undefined && (
            <div className="flex items-center justify-between border-b border-hairline py-3">
              <div className="flex items-center gap-2.5">
                <ApproveScopeIcon accountId={pendingScope.accountId} />
                <div className="flex items-baseline gap-2">
                  <span className="text-[14px] font-semibold text-ink">{pendingScope.primary}</span>
                  <span className="text-[12.5px] text-ink-muted">
                    {pendingScope.sourceKind} · {pendingScope.accessLabel}
                  </span>
                </div>
              </div>
              <span className="rounded-full bg-surface-selected px-2.5 py-0.5 text-[12px] font-semibold text-ink">
                Requested
              </span>
            </div>
          )}

          {existingScopes.map((scope) => (
            <div
              key={scope.id}
              className="flex items-center justify-between border-b border-hairline py-3 last:border-b-0"
            >
              <div className="flex items-center gap-2.5">
                <ApproveScopeIcon accountId={scope.accountId} />
                <div className="flex items-baseline gap-2">
                  <span className="text-[14px] font-medium text-ink-secondary">
                    {scope.primary}
                  </span>
                  <span className="text-[12.5px] text-ink-muted">{scope.sourceKind}</span>
                </div>
              </div>
              <span className="text-[12px] font-medium text-ink-muted">Already enabled</span>
            </div>
          ))}
        </div>
      </div>

      <footer className="flex items-center justify-between border-t border-hairline bg-surface-subtle px-7 py-4">
        <span className="text-[12px] text-ink-muted">Change anytime in Agents</span>
        <div className="inline-flex items-center gap-2.5">
          <ActionButton tone="secondary" size="md" onClick={onClose}>
            Not now
          </ActionButton>
          <ActionButton
            tone="primary"
            size="md"
            onClick={() => {
              void onApprove(agent.id).then((ok) => {
                if (ok) onClose();
              });
            }}
          >
            <ShieldCheck size={15} strokeWidth={2} />
            <span>Approve access</span>
          </ActionButton>
        </div>
      </footer>
    </OverlayShell>
  );
}
