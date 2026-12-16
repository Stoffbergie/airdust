import { Briefcase, Fingerprint } from "lucide-react";
import { useState } from "react";

import type { AgentConnection } from "../lib/workspaceTypes.ts";
import { ActionButton } from "./ui/action-button.tsx";
import { OverlayShell } from "./ui/overlay-shell.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

interface ApproveAgentModalProps {
  readonly agent?: AgentConnection | undefined;
  readonly onApprove: () => void;
  readonly onClose: () => void;
}

export function ApproveAgentModal({ agent, onApprove, onClose }: ApproveAgentModalProps) {
  const [approved, setApproved] = useState(false);
  const existingScopes = (agent?.scopes ?? []).filter(
    (sc) => sc.enabled && !sc.pendingRequest && !sc.privateLocked,
  );

  return (
    <OverlayShell onClose={onClose} title="Approve agent access" widthClass="w-[520px]">
      <div className="px-7 pt-6 pb-4">
        <div className="mb-1.5 text-[12.5px] font-medium text-ink-muted">
          {agent?.name ?? "Research"} · {agent?.client ?? "Codex"}
        </div>
        <h1 className="text-[21px] leading-[27px] font-semibold tracking-[-0.02em] text-ink">
          Allow Research to read Work calendar?
        </h1>
        <p className="mt-1.5 mb-5 text-[13.5px] leading-5 text-ink-secondary">
          Grants read-only access to event titles and open times on Work calendar. It cannot edit
          events or send invites.
        </p>

        <div className="border-t border-hairline">
          <div className="flex items-center justify-between border-b border-hairline py-3">
            <div className="flex items-center gap-2.5">
              <SourceBrandIcon kind="calendar" size={18} />
              <div className="flex items-baseline gap-2">
                <span className="text-[14px] font-semibold text-ink">Work</span>
                <span className="text-[12.5px] text-ink-muted">Calendar · Read only</span>
              </div>
            </div>
            {approved ? (
              <span className="rounded-full bg-ok-soft px-2.5 py-0.5 text-[12px] font-semibold text-ok">
                Approved
              </span>
            ) : (
              <span className="rounded-full bg-surface-sunk px-2.5 py-0.5 text-[12px] font-semibold text-ink">
                Requested
              </span>
            )}
          </div>

          {existingScopes.map((scope) => (
            <div
              key={scope.id}
              className="flex items-center justify-between border-b border-hairline py-3 last:border-b-0"
            >
              <div className="flex items-center gap-2.5">
                {scope.sourceKind === "Teams" ? (
                  <SourceBrandIcon kind="teams" size={16} />
                ) : (
                  <Briefcase size={15} strokeWidth={1.85} className="shrink-0 text-ink-muted" />
                )}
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
        {approved ? (
          <>
            <span className="text-[12px] font-medium text-ok">Verified with Touch ID</span>
            <div className="inline-flex items-center gap-2.5">
              <ActionButton tone="secondary" size="md" onClick={() => setApproved(false)}>
                Undo
              </ActionButton>
              <ActionButton
                tone="primary"
                size="md"
                onClick={() => {
                  onApprove();
                  onClose();
                }}
              >
                Done
              </ActionButton>
            </div>
          </>
        ) : (
          <>
            <span className="text-[12px] text-ink-muted">Change anytime in Agents</span>
            <div className="inline-flex items-center gap-2.5">
              <ActionButton tone="secondary" size="md" onClick={onClose}>
                Not now
              </ActionButton>
              <ActionButton tone="primary" size="md" onClick={() => setApproved(true)}>
                <Fingerprint size={15} strokeWidth={2} />
                <span>Approve with Touch ID</span>
              </ActionButton>
            </div>
          </>
        )}
      </footer>
    </OverlayShell>
  );
}
