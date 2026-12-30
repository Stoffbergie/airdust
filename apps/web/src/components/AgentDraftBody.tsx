import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { type ReactNode, type RefObject, useRef } from "react";

import type { DraftCitationView, DraftClaimView, WrittenText } from "@airdust/contracts";

import type { DraftPatch } from "../lib/draftActions.ts";
import { isSignatureKnown, type LookedUpSignature } from "../lib/mailSignature.ts";
import type { FailureNotice } from "../lib/notices.ts";
import type { AgentDraftDetailView, NavSection } from "../lib/workspaceTypes.ts";
import { DraftCitationBadge } from "./DraftCitationBadge.tsx";
import { DraftComposerActions } from "./DraftComposerActions.tsx";
import { DraftFiles } from "./DraftFiles.tsx";
import { DraftRecipientsStrip } from "./DraftRecipientsStrip.tsx";
import { MailSignature } from "./MailSignature.tsx";
import { MessageComposer } from "./MessageComposer.tsx";
import { ActionButton } from "./ui/action-button.tsx";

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
    <div className="border-b border-[var(--composer-divider)] px-4 py-2.5">
      {props.claims.map((claim) =>
        claim.removed ? (
          <div key={claim.id} className="flex items-center justify-between text-[12.5px] text-ok">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <CheckCircle2 size={14} aria-hidden="true" /> All statements match local sources.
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
            className="flex items-center justify-between gap-3 rounded-[8px] bg-overlap-soft px-3 py-2"
          >
            <div className="flex items-center gap-2 text-[12.5px] text-ink">
              <AlertTriangle size={14} className="shrink-0 text-overlap" aria-hidden="true" />
              <span>
                <strong className="font-semibold text-overlap">Unverified claim:</strong>{" "}
                {claim.reason}
              </span>
            </div>
            <ActionButton tone="soft" size="sm" onClick={() => props.onToggleClaim(claim.id)}>
              Remove sentence
            </ActionButton>
          </div>
        ),
      )}
    </div>
  );
}

function DraftComposerTop(props: {
  readonly inboxId: string;
  readonly draft: AgentDraftDetailView;
  readonly isLocked: boolean;
  readonly notice: string | undefined;
  readonly byline: ReactNode;
  readonly onUpdateDraft: (patch: DraftPatch) => void;
}) {
  const { draft, isLocked, notice } = props;
  return (
    <>
      {props.byline}
      {notice !== undefined && (
        <div
          className={`border-b border-[var(--composer-divider)] bg-[var(--composer-strip)] px-4 py-2 text-[12.5px] ${draft.isAgentRevoked ? "text-danger" : "text-ink-muted"}`}
        >
          {notice}
        </div>
      )}
      {draft.kind !== "chat" && draft.event?.before === undefined && (
        <DraftRecipientsStrip
          inboxId={props.inboxId}
          draft={draft}
          isLocked={isLocked}
          onUpdateDraft={props.onUpdateDraft}
        />
      )}
      <fieldset disabled={isLocked} className="contents">
        <DraftClaimsBar
          claims={draft.claims}
          onToggleClaim={(claimId) =>
            props.onUpdateDraft({ inboxId: props.inboxId, toggleClaimId: claimId })
          }
        />
      </fieldset>
    </>
  );
}

function DraftComposerAbove(props: {
  readonly draft: AgentDraftDetailView;
  readonly activeClaims: ReadonlyArray<DraftClaimView>;
  readonly onNavigateCitation: (section: NavSection, inboxId?: string, channelId?: string) => void;
}) {
  const { draft, activeClaims } = props;
  if (draft.bodyParagraphs.length === 0 && activeClaims.length === 0) return null;
  return (
    <div className="space-y-3 px-4 pt-3 text-[15px] leading-6 tracking-[-0.003em] text-ink">
      {draft.bodyParagraphs.length > 0 && (
        <DraftBodyWithCitations
          paragraphs={draft.bodyParagraphs}
          citations={draft.citations}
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
    </div>
  );
}

function DraftComposerBelow(props: {
  readonly draft: AgentDraftDetailView;
  readonly isApproving: boolean;
  readonly signature: LookedUpSignature;
  readonly withSignature: boolean | undefined;
  readonly onChangeSignature: (withSignature: boolean) => void;
}) {
  const { draft } = props;
  return (
    <>
      {draft.kind === "mail" && !draft.isAgentRevoked && (
        <fieldset disabled={props.isApproving} className="max-h-[140px] min-w-0 overflow-y-auto">
          <MailSignature
            signature={props.signature}
            withSignature={props.withSignature}
            onChange={props.onChangeSignature}
          />
        </fieldset>
      )}
      <DraftFiles files={draft.attachments} />
    </>
  );
}

/** Says what approving a draft does. */
function nameApproval({ kind, event, toRecipients }: AgentDraftDetailView): string {
  if (kind !== "event") return "Approve and send";
  if (event?.before !== undefined) return "Approve and change";
  return toRecipients.length > 0 ? "Approve and invite" : "Approve and add";
}

interface AgentDraftBodyProps {
  readonly boxRef?: RefObject<HTMLDivElement | null> | undefined;
  /** Says who wrote it and what it answers, where nothing around it does. */
  readonly byline?: ReactNode;
  readonly inboxId: string;
  readonly draft: AgentDraftDetailView;
  readonly isLocked: boolean;
  readonly allowSend: boolean;
  readonly isApproving: boolean;
  /** Why the draft was not approved just now. */
  readonly failure: FailureNotice | undefined;
  readonly problem: string | undefined;
  readonly written: WrittenText;
  readonly signature: LookedUpSignature;
  readonly withSignature: boolean | undefined;
  readonly activeClaims: ReadonlyArray<DraftClaimView>;
  readonly onChangeWritten: (written: WrittenText) => void;
  readonly onChangeSignature: (withSignature: boolean) => void;
  readonly onUpdateDraft: (patch: DraftPatch) => void;
  readonly onEnableSend: () => void;
  readonly onDiscard: () => void;
  readonly onApprove: () => void;
  readonly onNavigateCitation: (section: NavSection, inboxId?: string, channelId?: string) => void;
}

/** Inline composer for an agent draft reply, sharing the app's MessageComposer shell. */
export function AgentDraftBody(props: AgentDraftBodyProps) {
  const { draft, isLocked, signature, withSignature } = props;
  const ownBoxRef = useRef<HTMLDivElement>(null);
  const boxRef = props.boxRef ?? ownBoxRef;
  const isEvent = draft.kind === "event";
  const signatureReady = draft.kind !== "mail" || isSignatureKnown(signature, withSignature);
  const canApprove =
    !isLocked && !props.isApproving && props.problem === undefined && signatureReady;
  const notice = props.isApproving ? "Saving your changes before it is approved" : props.problem;

  return (
    <div className="flex max-h-[calc(100%-88px)] min-h-0 shrink-0 flex-col px-6 pt-2 pb-5">
      <MessageComposer
        boxRef={boxRef}
        messageKey={props.inboxId}
        accountId={draft.accountId}
        label={isEvent ? "Edit the notes of the event" : "Edit draft reply"}
        placeholder={isEvent ? "Add notes" : "Write a reply"}
        written={props.written}
        mayQuote={draft.parentContext !== undefined}
        isDisabled={isLocked}
        onChange={props.onChangeWritten}
        sendKey="modifier-enter"
        allowSend={props.allowSend}
        canSend={canApprove}
        onSend={() => {
          if (canApprove) props.onApprove();
        }}
        onEnableSend={draft.isAgentRevoked ? undefined : props.onEnableSend}
        top={
          <DraftComposerTop
            inboxId={props.inboxId}
            draft={draft}
            isLocked={isLocked}
            notice={notice}
            byline={props.byline}
            onUpdateDraft={props.onUpdateDraft}
          />
        }
        aboveText={
          <DraftComposerAbove
            draft={draft}
            activeClaims={props.activeClaims}
            onNavigateCitation={props.onNavigateCitation}
          />
        }
        below={
          <DraftComposerBelow
            draft={draft}
            isApproving={props.isApproving}
            signature={signature}
            withSignature={withSignature}
            onChangeSignature={props.onChangeSignature}
          />
        }
        actions={
          <DraftComposerActions
            isRevoked={draft.isAgentRevoked}
            canApprove={canApprove}
            failure={props.failure}
            approveLabel={nameApproval(draft)}
            onDiscard={props.onDiscard}
            onApprove={props.onApprove}
          />
        }
      />
    </div>
  );
}
