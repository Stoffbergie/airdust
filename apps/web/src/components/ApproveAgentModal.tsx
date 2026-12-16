import { Fingerprint } from "lucide-react";
import { useState } from "react";

import { OverlayShell } from "./ui/overlay-shell.tsx";

interface ApproveAgentModalProps {
  readonly onApprove: () => void;
  readonly onClose: () => void;
}

export function ApproveAgentModal({ onApprove, onClose }: ApproveAgentModalProps) {
  const [approved, setApproved] = useState(false);

  return (
    <OverlayShell onClose={onClose} title="Approve agent access" widthClass="w-[520px]">
      <div className="px-7 pt-6 pb-4">
        <div className="mb-1.5 text-[12.5px] font-medium text-ink-muted">Research · Codex</div>
        <h1 className="text-[21px] leading-[27px] font-semibold tracking-[-0.02em] text-ink">
          Allow Research to read Work calendar?
        </h1>
        <p className="mt-1.5 mb-5 text-[13.5px] leading-5 text-ink-secondary">
          Grants read-only access to event titles and open times on Work calendar. It cannot edit
          events or send invites.
        </p>

        <div className="border-t border-hairline">
          <div className="flex items-center justify-between border-b border-hairline py-3">
            <div className="flex items-baseline gap-2">
              <span className="text-[14px] font-semibold text-ink">Work</span>
              <span className="text-[12.5px] text-ink-muted">Calendar · Read only</span>
            </div>
            {approved ? (
              <span className="rounded-full bg-ok-soft px-2.5 py-1 text-[12px] font-semibold text-ok">
                Approved
              </span>
            ) : (
              <span className="rounded-full bg-accent-soft px-2.5 py-1 text-[12px] font-semibold text-accent-deep">
                Requested
              </span>
            )}
          </div>
          <div className="flex items-center justify-between py-3">
            <div className="flex items-baseline gap-2">
              <span className="text-[14px] font-medium text-ink-secondary">dirk@tidewell.co</span>
              <span className="text-[12.5px] text-ink-muted">Work mail · Read only</span>
            </div>
            <span className="text-[12px] font-medium text-ink-muted">Already enabled</span>
          </div>
        </div>
      </div>

      <footer className="flex items-center justify-between border-t border-hairline bg-surface-subtle px-7 py-4">
        {approved ? (
          <>
            <span className="text-[12px] font-medium text-ok">Verified with Touch ID</span>
            <div className="inline-flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setApproved(false)}
                className="airdust-press h-9 cursor-pointer rounded-[9px] border border-hairline-strong bg-[var(--sheet-canvas)] px-3.5 text-[13px] font-medium text-ink"
              >
                Undo
              </button>
              <button
                type="button"
                onClick={() => {
                  onApprove();
                  onClose();
                }}
                className="airdust-press h-9 cursor-pointer rounded-[9px] bg-ink px-4 text-[13.5px] font-semibold text-[var(--sheet-canvas)]"
              >
                Done
              </button>
            </div>
          </>
        ) : (
          <>
            <span className="text-[12px] text-ink-muted">Change anytime in Agents</span>
            <div className="inline-flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="airdust-press h-9 cursor-pointer rounded-[9px] border border-hairline-strong bg-[var(--sheet-canvas)] px-3.5 text-[13.5px] font-medium text-ink"
              >
                Not now
              </button>
              <button
                type="button"
                onClick={() => setApproved(true)}
                className="airdust-press inline-flex h-9 cursor-pointer items-center gap-2 rounded-[9px] bg-accent px-4 text-[13.5px] font-semibold text-white hover:bg-accent-deep"
              >
                <Fingerprint size={15} strokeWidth={2} />
                <span>Approve with Touch ID</span>
              </button>
            </div>
          </>
        )}
      </footer>
    </OverlayShell>
  );
}
