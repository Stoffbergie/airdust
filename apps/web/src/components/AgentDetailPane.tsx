import { Briefcase, CalendarDays, ChevronRight, User } from "lucide-react";

import type { AgentConnection, NavSection } from "../lib/workspaceTypes.ts";
import { ActionButton } from "./ui/action-button.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

interface AgentDetailPaneProps {
  readonly agent: AgentConnection;
  readonly revoked: boolean;
  readonly revokeStep: "idle" | "confirm" | "revoked";
  readonly onStartConfirm: () => void;
  readonly onCancelConfirm: () => void;
  readonly onConfirmRevoke: () => void;
  readonly onRestore: () => void;
  readonly onToggleScope: (scopeId: string) => void;
  readonly onOpenApproveModal: () => void;
  readonly onNavigateActivity: (section: NavSection, inboxId?: string) => void;
}

function ScopeLeadingIcon({
  accountId,
  privateLocked,
}: {
  readonly accountId: string;
  readonly privateLocked?: boolean | undefined;
}) {
  if (accountId.startsWith("teams:")) {
    return <SourceBrandIcon kind="teams" size={16} />;
  }
  if (accountId.startsWith("calendar:")) {
    return <CalendarDays size={15} strokeWidth={1.85} className="shrink-0 text-ink-muted" />;
  }
  if (privateLocked === true) {
    return <User size={15} strokeWidth={1.85} className="shrink-0 text-ink-muted" />;
  }
  return <Briefcase size={15} strokeWidth={1.85} className="shrink-0 text-ink-muted" />;
}

function RevokeControls({
  step,
  onStartConfirm,
  onCancelConfirm,
  onConfirmRevoke,
  onRestore,
}: {
  readonly step: "idle" | "confirm" | "revoked";
  readonly onStartConfirm: () => void;
  readonly onCancelConfirm: () => void;
  readonly onConfirmRevoke: () => void;
  readonly onRestore: () => void;
}) {
  if (step === "confirm") {
    return (
      <div className="inline-flex items-center gap-2">
        <span className="text-[12px] text-ink-secondary">Revoke enabled sources?</span>
        <ActionButton tone="secondary" size="sm" onClick={onCancelConfirm}>
          Cancel
        </ActionButton>
        <ActionButton tone="danger" size="sm" onClick={onConfirmRevoke}>
          Confirm revoke
        </ActionButton>
      </div>
    );
  }
  if (step === "revoked") {
    return (
      <div className="inline-flex items-center gap-2.5 text-[12.5px] font-medium text-ink-secondary">
        <span>Access revoked</span>
        <ActionButton tone="secondary" size="sm" onClick={onRestore}>
          Restore
        </ActionButton>
      </div>
    );
  }
  return (
    <ActionButton tone="secondary" size="sm" onClick={onStartConfirm}>
      Revoke access
    </ActionButton>
  );
}

function ScopeControl({
  scope,
  revoked,
  onToggle,
  onOpenApproveModal,
}: {
  readonly scope: AgentConnection["scopes"][number];
  readonly revoked: boolean;
  readonly onToggle: () => void;
  readonly onOpenApproveModal: () => void;
}) {
  if (scope.privateLocked) {
    return <span className="text-[12px] font-medium text-ink-muted">Private</span>;
  }
  if (scope.pendingRequest && !revoked) {
    return (
      <ActionButton tone="secondary" size="sm" onClick={onOpenApproveModal}>
        Review request
      </ActionButton>
    );
  }
  const active = !revoked && scope.enabled;
  const labelClass = active && scope.accessLabel.includes("draft") ? "text-ink" : "text-ink-muted";
  return (
    <div className="inline-flex items-center gap-3.5">
      <span className={`text-[12px] font-medium ${labelClass}`}>
        {active ? scope.accessLabel : "Off"}
      </span>
      <ToggleSwitch
        checked={active}
        disabled={revoked}
        onChange={onToggle}
        label={`Toggle ${scope.primary}`}
      />
    </div>
  );
}

function AgentActivityList({
  activity,
  onNavigateActivity,
}: {
  readonly activity: AgentConnection["activity"];
  readonly onNavigateActivity: (section: NavSection, inboxId?: string) => void;
}) {
  if (activity.length === 0) {
    return null;
  }
  return (
    <div>
      <div className="mb-1 text-[12px] font-semibold text-ink-muted">Recent activity</div>
      {activity.map((entry, idx) => (
        <button
          key={entry.id}
          type="button"
          onClick={() => onNavigateActivity(entry.targetSection, entry.targetInboxId)}
          className="flex w-full cursor-pointer items-center justify-between gap-4 border-b border-hairline py-2.5 text-left last:border-b-0 hover:opacity-80"
        >
          <span
            className={`text-[13.5px] ${
              idx === activity.length - 1 && activity.length > 1 ? "text-ink-secondary" : "text-ink"
            }`}
          >
            {entry.description}
          </span>
          <span className="inline-flex shrink-0 items-center gap-1.5 text-[12px] text-ink-muted tabular-nums">
            <span>{entry.time}</span>
            <ChevronRight size={13} strokeWidth={1.8} />
          </span>
        </button>
      ))}
    </div>
  );
}

export function AgentDetailPane({
  agent,
  revoked,
  revokeStep,
  onStartConfirm,
  onCancelConfirm,
  onConfirmRevoke,
  onRestore,
  onToggleScope,
  onOpenApproveModal,
  onNavigateActivity,
}: AgentDetailPaneProps) {
  return (
    <main className="airdust-sheet-canvas flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-hairline px-7">
        <span className="text-[12.5px] text-ink-secondary">
          {revoked ? "Access revoked · All local scopes paused" : agent.approvedDate}
        </span>
        <RevokeControls
          step={revokeStep}
          onStartConfirm={onStartConfirm}
          onCancelConfirm={onCancelConfirm}
          onConfirmRevoke={onConfirmRevoke}
          onRestore={onRestore}
        />
      </header>

      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[740px] flex-col px-10 py-8">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-[26px] leading-8 font-[650] tracking-[-0.025em] text-ink">
                {agent.name}
              </h2>
              <div className="mt-1 mb-6 text-[13.5px] text-ink-muted">
                {revoked
                  ? `Access revoked · ${agent.client}`
                  : `Connected to ${agent.client} on this Mac`}
              </div>
            </div>
            {agent.statusBadge !== undefined && !revoked && (
              <ActionButton tone="primary" size="md" onClick={onOpenApproveModal}>
                Review request
              </ActionButton>
            )}
          </div>

          <div className="mb-7 border-y border-hairline">
            <div className="grid grid-cols-[88px_1fr] gap-3.5 border-b border-hairline py-2.5 text-[14px]">
              <span className="font-semibold text-ink-muted">Can</span>
              <span className="text-ink">
                {revoked ? "No active local access while revoked" : agent.can}
              </span>
            </div>
            <div className="grid grid-cols-[88px_1fr] gap-3.5 py-2.5 text-[14px]">
              <span className="font-semibold text-ink-muted">Cannot</span>
              <span className="text-ink-secondary">{agent.cannot}</span>
            </div>
          </div>

          <div className="mb-7">
            <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">
              Sources this agent can see
            </div>
            {agent.scopes.map((scope) => (
              <div
                key={scope.id}
                className="flex items-center justify-between border-b border-hairline py-[13px] last:border-b-0"
              >
                <div className="flex items-center gap-2.5">
                  <ScopeLeadingIcon
                    accountId={scope.accountId}
                    privateLocked={scope.privateLocked}
                  />
                  <div className="flex items-baseline gap-2">
                    <span
                      className={`text-[14px] font-medium ${
                        scope.privateLocked || !scope.enabled || revoked
                          ? "text-ink-muted"
                          : "text-ink"
                      }`}
                    >
                      {scope.primary}
                    </span>
                    <span className="text-[12.5px] text-ink-muted">{scope.sourceKind}</span>
                  </div>
                </div>
                <ScopeControl
                  scope={scope}
                  revoked={revoked}
                  onToggle={() => onToggleScope(scope.id)}
                  onOpenApproveModal={onOpenApproveModal}
                />
              </div>
            ))}
          </div>

          <AgentActivityList activity={agent.activity} onNavigateActivity={onNavigateActivity} />
        </div>
      </div>
    </main>
  );
}
