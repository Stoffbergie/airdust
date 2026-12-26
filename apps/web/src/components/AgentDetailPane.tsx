import { ChevronRight } from "lucide-react";

import { formatPastDate, formatPastTime } from "../lib/pastTime.ts";
import type { AccountSummary, AgentConnection, NavSection } from "../lib/workspaceTypes.ts";
import { AgentAccountList } from "./AgentAccountList.tsx";
import { ActionButton } from "./ui/action-button.tsx";

type AccessStep = "idle" | "confirm-revoke" | "revoked" | "confirm-remove";

interface AgentDetailPaneProps {
  readonly agent: AgentConnection;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly revoked: boolean;
  readonly isConfirming: boolean;
  readonly isBusy: boolean;
  readonly onStartConfirm: () => void;
  readonly onCancelConfirm: () => void;
  readonly onConfirm: () => void;
  readonly onRestore: () => void;
  readonly onChangeAccount: (accountId: string, enabled: boolean) => void;
  readonly canOpenActivity: (entry: AgentConnection["activity"][number]) => boolean;
  readonly onNavigateActivity: (section: NavSection, targetId?: string, channelId?: string) => void;
}

function resolveAccessStep(isRevoked: boolean, isConfirming: boolean): AccessStep {
  if (isRevoked) {
    return isConfirming ? "confirm-remove" : "revoked";
  }
  return isConfirming ? "confirm-revoke" : "idle";
}

function AccessControls({
  step,
  isBusy,
  canRestore,
  onStartConfirm,
  onCancelConfirm,
  onConfirm,
  onRestore,
}: {
  readonly step: AccessStep;
  readonly isBusy: boolean;
  readonly canRestore: boolean;
  readonly onStartConfirm: () => void;
  readonly onCancelConfirm: () => void;
  readonly onConfirm: () => void;
  readonly onRestore: () => void;
}) {
  if (step === "confirm-revoke" || step === "confirm-remove") {
    const isRemoving = step === "confirm-remove";
    return (
      <div className="inline-flex items-center gap-2">
        <span className="text-[12px] text-ink-secondary">
          {isRemoving ? "Remove this connection?" : "Revoke all access?"}
        </span>
        <ActionButton tone="secondary" size="sm" disabled={isBusy} onClick={onCancelConfirm}>
          Cancel
        </ActionButton>
        <ActionButton tone="danger" size="sm" disabled={isBusy} onClick={onConfirm}>
          {isRemoving ? "Confirm remove" : "Confirm revoke"}
        </ActionButton>
      </div>
    );
  }
  if (step === "revoked") {
    return (
      <div className="inline-flex items-center gap-2">
        <ActionButton tone="secondary" size="sm" onClick={onStartConfirm}>
          Remove
        </ActionButton>
        {canRestore && (
          <ActionButton tone="secondary" size="sm" onClick={onRestore}>
            Restore
          </ActionButton>
        )}
      </div>
    );
  }
  return (
    <ActionButton tone="secondary" size="sm" onClick={onStartConfirm}>
      Revoke access
    </ActionButton>
  );
}

function describeAccess(agent: AgentConnection): string {
  if (agent.isAltered && agent.revoked) {
    return "Nothing. Connect the assistant again to use it.";
  }
  if (agent.isAltered) {
    return "Nothing, because this connection was changed outside Airdust. Connect the assistant again.";
  }
  return agent.revoked ? "Nothing while access is revoked" : "Read and search the accounts below";
}

function AgentActivityList({
  activity,
  canOpenActivity,
  onNavigateActivity,
}: {
  readonly activity: AgentConnection["activity"];
  readonly canOpenActivity: (entry: AgentConnection["activity"][number]) => boolean;
  readonly onNavigateActivity: (section: NavSection, targetId?: string, channelId?: string) => void;
}) {
  if (activity.length === 0) {
    return null;
  }
  return (
    <div>
      <div className="mb-1 text-[12px] font-semibold text-ink-muted">Recent activity</div>
      {activity.map((entry) => {
        const canOpen = canOpenActivity(entry);
        return (
          <button
            key={entry.id}
            type="button"
            disabled={!canOpen}
            onClick={() =>
              onNavigateActivity(entry.targetSection, entry.targetInboxId, entry.targetChannelId)
            }
            className="-mx-2.5 flex w-[calc(100%+20px)] items-center justify-between gap-4 border-b border-hairline px-2.5 py-2.5 text-left last:border-b-0 enabled:cursor-pointer enabled:hover:bg-surface-hover"
          >
            <span className="flex min-w-0 gap-3 text-[13.5px] text-ink-muted">
              {entry.title !== undefined && (
                <b className="truncate font-semibold text-ink">{entry.title}</b>
              )}
              <span className={entry.title === undefined ? "truncate" : "shrink-0"}>
                {entry.description}
              </span>
            </span>
            <span className="inline-flex shrink-0 items-center gap-1.5 text-[12px] text-ink-muted tabular-nums">
              <span>{formatPastTime(entry.at)}</span>
              {canOpen ? (
                <ChevronRight size={13} strokeWidth={1.8} />
              ) : (
                <span className="w-[13px]" />
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function AgentDetailPane({
  agent,
  accounts,
  revoked,
  isConfirming,
  isBusy,
  onStartConfirm,
  onCancelConfirm,
  onConfirm,
  onRestore,
  onChangeAccount,
  canOpenActivity,
  onNavigateActivity,
}: AgentDetailPaneProps) {
  return (
    <main className="airdust-sheet-canvas flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-hairline px-7">
        <span className="text-[12.5px] text-ink-secondary">
          {revoked ? "Access revoked" : `Connected ${formatPastDate(agent.connectedAt)}`}
        </span>
        <AccessControls
          step={resolveAccessStep(revoked, isConfirming)}
          isBusy={isBusy}
          canRestore={!agent.isAltered}
          onStartConfirm={onStartConfirm}
          onCancelConfirm={onCancelConfirm}
          onConfirm={onConfirm}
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
          </div>

          <div className="mb-7 border-y border-hairline">
            <div className="grid grid-cols-[88px_1fr] gap-3.5 border-b border-hairline py-2.5 text-[14px]">
              <span className="font-semibold text-ink-muted">Can</span>
              <span className="text-ink">{describeAccess(agent)}</span>
            </div>
            <div className="grid grid-cols-[88px_1fr] gap-3.5 py-2.5 text-[14px]">
              <span className="font-semibold text-ink-muted">Cannot</span>
              <span className="text-ink-secondary">
                Send, change or delete anything, or see an account that is off
              </span>
            </div>
          </div>

          <div className="mb-7">
            <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">
              {revoked && !agent.isAltered
                ? "Restoring gives back"
                : "Accounts this agent can read"}
            </div>
            <AgentAccountList
              accounts={accounts}
              allowedIds={agent.accountIds}
              disabled={revoked || agent.isAltered}
              onChange={onChangeAccount}
            />
          </div>

          <AgentActivityList
            activity={agent.activity}
            canOpenActivity={canOpenActivity}
            onNavigateActivity={onNavigateActivity}
          />
        </div>
      </div>
    </main>
  );
}
