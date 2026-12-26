import { AlertTriangle, CheckCircle2, Plus, X } from "lucide-react";
import { useState } from "react";

import type { DraftCitationView, DraftClaimView } from "@airdust/contracts";

import type { AgentDraftDetailView, InboxItem, NavSection } from "../lib/workspaceTypes.ts";
import { DraftCitationBadge } from "./DraftCitationBadge.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { AttachmentChip } from "./ui/attachment-chip.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { ChannelEmblem } from "./ui/channel-emblem.tsx";

export interface DraftPatch {
  readonly inboxId: string;
  readonly closingText?: string | undefined;
  readonly toggleClaimId?: string | undefined;
  readonly removeToEmail?: string | undefined;
  readonly addToRecipient?: { readonly name: string; readonly email: string } | undefined;
}

type DraftRecipient = AgentDraftDetailView["toRecipients"][number];

/** Always writes the address out, so that a lookalike of a known sender can be told apart. */
function RecipientLabel({ name, email }: DraftRecipient) {
  return (
    <span className="min-w-0 [overflow-wrap:anywhere]">
      {name !== email && <bdi className="mr-1">{name}</bdi>}
      <bdi className="text-ink-secondary">{email}</bdi>
    </span>
  );
}

function DraftCardHeaderStrip(props: {
  readonly inboxId: string;
  readonly draft: AgentDraftDetailView;
  readonly onUpdateDraft: (patch: DraftPatch) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [newRecip, setNewRecip] = useState("");
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline bg-surface-subtle px-4 py-2.5 text-[12px]">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
        <span className="font-semibold text-ink">Draft reply</span>
        <span className="text-ink-muted">·</span>
        <span className="text-ink-muted">To</span>
        {props.draft.toRecipients.map((recip) => (
          <span
            key={recip.email}
            className="inline-flex min-w-0 items-center gap-1 rounded-full border border-hairline bg-[var(--sheet-canvas)] py-0.5 pr-1.5 pl-2 text-ink"
          >
            <RecipientLabel {...recip} />
            <button
              type="button"
              aria-label={`Remove ${recip.name}`}
              onClick={() =>
                props.onUpdateDraft({ inboxId: props.inboxId, removeToEmail: recip.email })
              }
              className="cursor-pointer text-ink-muted hover:text-ink"
            >
              <X size={11} />
            </button>
          </span>
        ))}
        {props.draft.ccRecipients.length > 0 && <span className="ml-1 text-ink-muted">Cc</span>}
        {props.draft.ccRecipients.map((recip) => (
          <span
            key={recip.email}
            className="inline-flex min-w-0 rounded-full border border-hairline bg-[var(--sheet-canvas)] px-2 py-0.5 text-ink"
          >
            <RecipientLabel {...recip} />
          </span>
        ))}
        {props.draft.parentContext?.isSenderOnly === true && (
          <span className="ml-1 text-ink-muted">Not downloaded, others unknown</span>
        )}
      </div>
      {adding ? (
        <input
          type="text"
          aria-label="Add recipient email"
          value={newRecip}
          onChange={(e) => setNewRecip(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && newRecip.trim().length > 0) {
              props.onUpdateDraft({
                inboxId: props.inboxId,
                addToRecipient: { name: newRecip.trim(), email: newRecip.trim() },
              });
              setNewRecip("");
              setAdding(false);
            }
            if (e.key === "Escape") setAdding(false);
          }}
          placeholder="name@domain.co"
          className="w-36 rounded-full border border-hairline-strong bg-[var(--sheet-canvas)] px-2.5 py-0.5 text-[12px] text-ink outline-none"
        />
      ) : (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="inline-flex cursor-pointer items-center gap-0.5 rounded-full border border-dashed border-hairline-strong px-2 py-0.5 text-[11.5px] text-ink-muted hover:text-ink"
        >
          <Plus size={11} /> Add
        </button>
      )}
    </div>
  );
}

function DraftBodyWithCitations(props: {
  readonly paragraphs: ReadonlyArray<string>;
  readonly citations: ReadonlyArray<DraftCitationView>;
  readonly onNavigate: (section: NavSection, inboxId?: string, channelId?: string) => void;
}) {
  const byIdx = new Map(props.citations.map((c) => [c.index, c]));
  return (
    <>
      {props.paragraphs.map((para, pIdx) => (
        <div key={`p-${String(pIdx)}`} className="whitespace-pre-line">
          {para.split(/(\[\d+\])/g).map((part, sIdx) => {
            const match = /^\[(\d+)\]$/.exec(part);
            const cite = match !== null ? byIdx.get(Number(match[1])) : undefined;
            if (cite !== undefined) {
              return (
                <DraftCitationBadge
                  key={`p-${String(pIdx)}-c-${String(sIdx)}`}
                  citation={cite}
                  onJump={props.onNavigate}
                />
              );
            }
            return <span key={`p-${String(pIdx)}-t-${String(sIdx)}`}>{part}</span>;
          })}
        </div>
      ))}
    </>
  );
}

function DraftClaimsBar(props: {
  readonly claims: ReadonlyArray<DraftClaimView>;
  readonly onToggleClaim: (claimId: string) => void;
}) {
  if (props.claims.length === 0) return null;
  return (
    <div className="border-t border-hairline px-5 py-3">
      {props.claims.map((claim) =>
        claim.removed ? (
          <div key={claim.id} className="flex items-center justify-between text-[12.5px] text-ok">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <CheckCircle2 size={14} /> All statements match local sources.
            </span>
            <button
              type="button"
              onClick={() => props.onToggleClaim(claim.id)}
              className="cursor-pointer font-semibold hover:underline"
            >
              Restore
            </button>
          </div>
        ) : (
          <div
            key={claim.id}
            className="flex items-center justify-between gap-3 rounded-[8px] border border-overlap/25 bg-overlap-soft px-3 py-2"
          >
            <div className="flex items-center gap-2 text-[12.5px] text-ink">
              <AlertTriangle size={14} className="shrink-0 text-overlap" />
              <span>
                <strong className="font-semibold text-overlap">Unverified claim:</strong>{" "}
                {claim.reason}
              </span>
            </div>
            <ActionButton tone="secondary" size="sm" onClick={() => props.onToggleClaim(claim.id)}>
              Remove sentence
            </ActionButton>
          </div>
        ),
      )}
    </div>
  );
}

function DraftParentCard({
  parentContext,
}: {
  readonly parentContext: NonNullable<AgentDraftDetailView["parentContext"]>;
}) {
  return (
    <div className="mt-4 rounded-[11px] border border-hairline bg-surface-subtle px-4 py-3">
      <div className="flex items-center gap-2 text-[12px]">
        <AvatarBadge
          initials={parentContext.initials}
          tint={parentContext.tint}
          avatarUrl={parentContext.avatarUrl}
          size="sm"
        />
        <span className="font-semibold text-ink">{parentContext.author}</span>
        <span className="truncate text-ink-muted">{parentContext.recipientsLine}</span>
      </div>
      <p className="mt-1.5 text-[13px] leading-[1.5] text-ink-secondary">
        {parentContext.excerpt}
        {parentContext.isExcerptCut === true && "…"}
      </p>
      {parentContext.isExcerptCut === true && (
        <p className="mt-1.5 text-[12px] text-ink-muted">
          Only the start is shown. The reply quotes the whole message if it can still be read
        </p>
      )}
    </div>
  );
}

/** Main scrollable body for an Agent Draft matching Doop `04` bordered draft card structure. */
export function AgentDraftBody(props: {
  readonly item: InboxItem;
  readonly draft: AgentDraftDetailView | undefined;
  readonly isLocked: boolean;
  readonly closingText: string;
  readonly onTypeClosing: (text: string) => void;
  readonly activeClaims: ReadonlyArray<DraftClaimView>;
  readonly onUpdateDraft: (patch: DraftPatch) => void;
  readonly onNavigateCitation: (section: NavSection, inboxId?: string, channelId?: string) => void;
}) {
  const { item, draft, activeClaims } = props;
  const isChatDraft = draft?.kind === "chat";
  const citations = draft?.citations ?? [];

  return (
    <>
      <div className="flex items-center gap-2.5">
        {isChatDraft && draft.channelId !== undefined && <ChannelEmblem size="sm" />}
        <h2 className="text-[24px] leading-[30px] font-[650] tracking-[-0.025em] text-ink">
          {draft?.subject ?? item.title}
        </h2>
      </div>

      {draft?.parentContext !== undefined && (
        <DraftParentCard parentContext={draft.parentContext} />
      )}

      <div className="mt-5 overflow-hidden rounded-[13px] border border-hairline-strong bg-[var(--sheet-canvas)]">
        {!isChatDraft && draft !== undefined && (
          <fieldset disabled={props.isLocked} className="contents">
            <DraftCardHeaderStrip
              inboxId={item.id}
              draft={draft}
              onUpdateDraft={props.onUpdateDraft}
            />
          </fieldset>
        )}
        <div className="space-y-3.5 px-5 py-4 text-[14.5px] leading-[1.6] text-ink">
          {draft !== undefined && (
            <DraftBodyWithCitations
              paragraphs={draft.bodyParagraphs}
              citations={citations}
              onNavigate={props.onNavigateCitation}
            />
          )}
          {activeClaims.map((claim) => (
            <p key={claim.id}>
              <span className="underline decoration-overlap decoration-dotted underline-offset-4">
                {claim.sentence}
              </span>
            </p>
          ))}
          <textarea
            aria-label="Edit draft closing"
            value={props.closingText}
            readOnly={props.isLocked}
            onChange={(e) => {
              props.onTypeClosing(e.target.value);
              props.onUpdateDraft({ inboxId: item.id, closingText: e.target.value });
            }}
            className="-ml-1 block field-sizing-content min-h-[78px] w-full resize-none rounded-[7px] border border-transparent bg-transparent p-1 text-[14.5px] leading-[1.6] text-ink outline-none hover:border-hairline focus:border-hairline-strong focus-visible:outline-none"
          />
        </div>
        {draft !== undefined && draft.attachments.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-t border-hairline bg-surface-subtle px-5 py-2.5">
            {draft.attachments.map((file) => (
              <AttachmentChip key={file.id} name={file.name} size={file.sizeLabel} />
            ))}
          </div>
        )}
        <fieldset disabled={props.isLocked} className="contents">
          <DraftClaimsBar
            claims={draft?.claims ?? []}
            onToggleClaim={(claimId) =>
              props.onUpdateDraft({ inboxId: item.id, toggleClaimId: claimId })
            }
          />
        </fieldset>
      </div>

      {citations.length > 0 && (
        <div className="mt-5 flex flex-col items-start gap-1.5 text-[12.5px] text-ink-secondary">
          <div className="text-[11.5px] font-medium text-ink-muted">Sources</div>
          {citations.map((cite) => (
            <button
              key={cite.index}
              type="button"
              onClick={() =>
                props.onNavigateCitation(cite.targetSection, cite.targetInboxId, cite.channelId)
              }
              className="cursor-pointer text-left hover:text-ink hover:underline"
            >
              <span className="mr-1.5 font-semibold text-ink">{cite.index}</span>
              {cite.authorName} · {cite.title} ({cite.time})
            </button>
          ))}
        </div>
      )}
    </>
  );
}
