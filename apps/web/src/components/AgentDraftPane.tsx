import { toast } from "@ui-sdk/react/toast";
import { AlertTriangle, CheckCircle2, Trash2 } from "lucide-react";

import { DEFAULT_DRAFT_CLOSING, type DraftEditState } from "../lib/useInboxState.ts";
import type { InboxItem } from "../lib/workspaceTypes.ts";
import { ActionButton } from "./ui/action-button.tsx";
import { AttachmentChip } from "./ui/attachment-chip.tsx";
import { DraftRefPill } from "./ui/draft-ref-pill.tsx";
import { IconTooltip } from "./ui/icon-tooltip.tsx";

interface AgentDraftPaneProps {
  readonly item: InboxItem;
  readonly draftEdit?: DraftEditState | undefined;
  readonly onUpdateDraftEdit: (patch: Partial<DraftEditState>) => void;
  readonly onDiscard: (id: string) => void;
  readonly onApproveAndSend: (id: string) => void;
  readonly onJumpToSource: (inboxId: string) => void;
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
    <div className="mt-6 flex items-center justify-between gap-4 rounded-[10px] border border-overlap/25 bg-overlap-soft px-4 py-3">
      <div className="flex items-center gap-2.5 text-[13px] text-ink">
        <AlertTriangle size={16} className="shrink-0 text-overlap" />
        <span>
          <strong className="font-semibold text-overlap">1 unverified claim:</strong> No signed DPA
          found in enabled mail or chats.
        </span>
      </div>
      <ActionButton tone="secondary" size="sm" onClick={onToggle}>
        Remove sentence
      </ActionButton>
    </div>
  );
}

function DraftSourcesCited({ onJumpToSource }: { readonly onJumpToSource: (id: string) => void }) {
  return (
    <div className="mt-7 border-t border-hairline pt-4">
      <div className="mb-2 text-[12px] font-semibold text-ink-muted">Sources cited</div>
      <div className="ml-1 flex flex-col items-start gap-2 border-l border-hairline-strong pl-3.5 text-[13px] text-ink-secondary">
        <button
          type="button"
          onClick={() => onJumpToSource("mail-daniel")}
          className="cursor-pointer text-left hover:text-ink hover:underline"
        >
          <span className="mr-1.5 font-semibold text-ink">1</span>
          Daniel Kessler · Contract renewal redlines · §4.2 (Yesterday 17:04)
        </button>
        <button
          type="button"
          onClick={() => onJumpToSource("mail-annelie")}
          className="cursor-pointer text-left hover:text-ink hover:underline"
        >
          <span className="mr-1.5 font-semibold text-ink">2</span>
          Annelie Kruger · Q4 board deck: runway table updated (Today 09:42)
        </button>
      </div>
    </div>
  );
}

function DanielDraftIntro({ claimRemoved }: { readonly claimRemoved: boolean }) {
  return (
    <>
      <p>Hi Daniel,</p>
      <p>
        Thanks for sending the updated markup on §4.2. Your cap language matches what we agreed in
        yesterday’s email thread
        <sup className="ml-0.5 font-semibold text-ink">1</sup> and keeps our annual renewal window
        aligned with Q4 sign-off
        <sup className="ml-0.5 font-semibold text-ink">2</sup>.
      </p>
      {!claimRemoved && (
        <p>
          <span className="underline decoration-overlap decoration-dotted underline-offset-4">
            Our legal team already signed the amended Data Processing Addendum on Monday and
            attached it to the portal.
          </span>
        </p>
      )}
    </>
  );
}

export function AgentDraftPane({
  item,
  draftEdit,
  onUpdateDraftEdit,
  onDiscard,
  onApproveAndSend,
  onJumpToSource,
}: AgentDraftPaneProps) {
  const claimRemoved = draftEdit?.claimRemoved ?? false;
  const closingText = draftEdit?.closingText ?? DEFAULT_DRAFT_CLOSING;
  const isDanielDraft = item.id === "draft-daniel";
  const canApprove = !isDanielDraft || claimRemoved;
  const draftRef = isDanielDraft ? "airdust:draft/dk-42" : `airdust:draft/${item.id}`;
  const recipientLine =
    draftEdit?.recipient ??
    (isDanielDraft ? "Daniel Kessler" : item.sender.replace(/^Draft · /, ""));
  const attachments = draftEdit?.attachments ?? [];

  return (
    <main className="airdust-sheet-canvas flex min-w-0 flex-col overflow-hidden">
      <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-hairline px-6">
        <div className="inline-flex items-center gap-2.5">
          <span className="text-[12.5px] text-ink-secondary">
            Draft by Claude Desktop · {item.account}
          </span>
          <DraftRefPill value={draftRef} onCopied={(ref) => toast(`Copied ${ref}`)} />
        </div>
        <IconTooltip label="Discard draft">
          <button
            type="button"
            onClick={() => onDiscard(item.id)}
            aria-label="Discard draft"
            className="airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] text-ink-secondary hover:bg-surface-hover hover:text-danger"
          >
            <Trash2 size={15.5} strokeWidth={1.85} />
          </button>
        </IconTooltip>
      </header>

      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[740px] px-10 py-8">
          <h2 className="text-[26px] leading-8 font-semibold tracking-[-0.025em] text-ink">
            {isDanielDraft ? "Re: Contract renewal redlines · §4.2" : item.title}
          </h2>
          <div className="mt-1.5 text-[13px] text-ink-muted">
            To {recipientLine} · Sending from dirk@tidewell.co (known recipient)
          </div>

          <div className="mt-7 max-w-[64ch] space-y-4 text-[15px] leading-[1.65] text-ink">
            {isDanielDraft && <DanielDraftIntro claimRemoved={claimRemoved} />}
            <textarea
              aria-label="Edit draft closing"
              rows={isDanielDraft ? 2 : 5}
              value={closingText}
              onChange={(event) => onUpdateDraftEdit({ closingText: event.target.value })}
              className="-ml-1 w-full resize-none rounded-[7px] border border-transparent bg-transparent p-1 text-[15px] leading-[1.65] text-ink hover:border-hairline focus:border-hairline-strong"
            />
            {attachments.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {attachments.map((file) => (
                  <AttachmentChip key={file.id} name={file.name} size={file.size} />
                ))}
              </div>
            )}
          </div>

          {isDanielDraft && <DraftSourcesCited onJumpToSource={onJumpToSource} />}

          {isDanielDraft && (
            <ClaimVerificationBar
              claimRemoved={claimRemoved}
              onToggle={() => onUpdateDraftEdit({ claimRemoved: !claimRemoved })}
            />
          )}

          <div className="mt-6 flex items-center justify-between border-t border-hairline pt-4">
            <span className="text-[12.5px] text-ink-muted">
              {canApprove
                ? "Sending requires your click · 10s undo window"
                : "Resolve 1 unverified claim to enable Approve and send"}
            </span>
            <div className="inline-flex items-center gap-2.5">
              <ActionButton tone="secondary" size="md" onClick={() => onDiscard(item.id)}>
                Discard
              </ActionButton>
              <ActionButton
                tone="primary"
                size="md"
                disabled={!canApprove}
                onClick={() => onApproveAndSend(item.id)}
              >
                Approve and send
              </ActionButton>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
