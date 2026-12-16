import { AlertTriangle, CheckCircle2, Trash2 } from "lucide-react";
import { useState } from "react";

import type { InboxItem } from "../lib/workspaceTypes.ts";

interface AgentDraftPaneProps {
  readonly item: InboxItem;
  readonly onDiscard: (id: string) => void;
  readonly onApproveAndSend: (id: string) => void;
}

function ClaimVerificationBar({
  claimRemoved,
  onToggle,
}: {
  readonly claimRemoved: boolean;
  readonly onToggle: () => void;
}) {
  if (claimRemoved) {
    return (
      <div className="mt-6 flex items-center justify-between rounded-[10px] border border-ok/25 bg-ok-soft px-4 py-3 text-[13px] text-ok">
        <span className="inline-flex items-center gap-2 font-medium">
          <CheckCircle2 size={15} />
          All statements match local sources. Ready for approval.
        </span>
        <button
          type="button"
          onClick={onToggle}
          className="cursor-pointer font-semibold hover:underline"
        >
          Restore
        </button>
      </div>
    );
  }
  return (
    <div className="mt-6 flex items-center justify-between gap-4 rounded-[10px] border border-danger/25 bg-danger-soft px-4 py-3">
      <div className="flex items-center gap-2.5 text-[13px] text-ink">
        <AlertTriangle size={16} className="shrink-0 text-danger" />
        <span>
          <strong className="font-semibold text-danger">1 unverified claim:</strong> No signed DPA
          found in enabled mail or chats.
        </span>
      </div>
      <button
        type="button"
        onClick={onToggle}
        className="airdust-press shrink-0 cursor-pointer rounded-[7px] border border-danger/30 bg-[var(--sheet-canvas)] px-3 py-1.5 text-[12.5px] font-semibold text-danger hover:bg-danger-soft"
      >
        Remove sentence
      </button>
    </div>
  );
}

export function AgentDraftPane({ item, onDiscard, onApproveAndSend }: AgentDraftPaneProps) {
  const [claimRemoved, setClaimRemoved] = useState(false);

  return (
    <main className="airdust-sheet-canvas flex min-w-0 flex-col overflow-hidden rounded-[14px]">
      <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-hairline pr-6 pl-7">
        <span className="text-[12.5px] text-ink-secondary">
          Draft by Inbox assistant (Claude Desktop) · {item.account}
        </span>
        <button
          type="button"
          onClick={() => onDiscard(item.id)}
          title="Discard draft"
          aria-label="Discard draft"
          className="airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] text-ink-secondary hover:bg-surface-hover hover:text-danger"
        >
          <Trash2 size={16} strokeWidth={2} />
        </button>
      </header>

      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[740px] px-10 py-8">
          <h2 className="text-[26px] leading-8 font-semibold tracking-[-0.025em] text-ink">
            Re: Contract renewal redlines · §4.2
          </h2>
          <div className="mt-1.5 text-[13px] text-ink-muted">
            To Daniel Kessler · Sending from dirk@tidewell.co (known recipient)
          </div>

          <div className="mt-7 max-w-[64ch] space-y-4 text-[15px] leading-[1.65] text-ink">
            <p>Hi Daniel,</p>
            <p>
              Thanks for sending the updated markup on §4.2. Your cap language matches what we
              agreed in yesterday’s email thread
              <sup className="ml-0.5 font-semibold text-accent-deep">1</sup> and keeps our annual
              renewal window aligned with Q4 sign-off
              <sup className="ml-0.5 font-semibold text-accent-deep">2</sup>.
            </p>
            {!claimRemoved && (
              <p>
                <span className="underline decoration-danger decoration-dotted underline-offset-4">
                  Our legal team already signed the amended Data Processing Addendum on Monday and
                  attached it to the portal.
                </span>
              </p>
            )}
            <p>
              If this looks clean on your side, we can counter-sign tomorrow morning.
              <br />
              Best, Dirk
            </p>
          </div>

          <div className="mt-7 border-t border-hairline pt-4">
            <div className="mb-2 text-[12px] font-semibold text-ink-muted">Sources cited</div>
            <div className="ml-1 space-y-2 border-l border-hairline-strong pl-3.5 text-[13px] text-ink-secondary">
              <div>
                <span className="mr-1.5 font-semibold text-accent-deep">1</span>
                Daniel Kessler · Contract renewal redlines · §4.2 (Yesterday 17:04)
              </div>
              <div>
                <span className="mr-1.5 font-semibold text-accent-deep">2</span>
                Annelie Kruger · Q4 board deck: runway table updated (Today 09:42)
              </div>
            </div>
          </div>

          <ClaimVerificationBar
            claimRemoved={claimRemoved}
            onToggle={() => setClaimRemoved((prev) => !prev)}
          />

          <div className="mt-6 flex items-center justify-between border-t border-hairline pt-4">
            <span className="text-[12.5px] text-ink-muted">
              {claimRemoved
                ? "Sending requires your click · 10s undo window"
                : "Resolve 1 unverified claim to enable Approve and send"}
            </span>
            <div className="inline-flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => onDiscard(item.id)}
                className="airdust-press h-9 cursor-pointer rounded-[9px] border border-hairline-strong bg-[var(--sheet-canvas)] px-3.5 text-[13.5px] font-medium text-ink hover:bg-surface-hover"
              >
                Discard
              </button>
              <button
                type="button"
                disabled={!claimRemoved}
                onClick={() => onApproveAndSend(item.id)}
                className={`airdust-press h-9 rounded-[9px] px-4 text-[13.5px] font-semibold ${
                  claimRemoved
                    ? "cursor-pointer bg-accent text-white hover:bg-accent-deep"
                    : "cursor-not-allowed bg-surface-sunk text-ink-muted"
                }`}
              >
                Approve and send
              </button>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
