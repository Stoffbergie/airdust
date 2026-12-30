// @effect-diagnostics globalTimers:off
import { Trash2 } from "lucide-react";
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";

import type { WrittenText } from "@airdust/contracts";

import type { ApproveDraftInput, DraftApproval, DraftPatch } from "../lib/draftActions.ts";
import { hideDraftFailure, moveDraftFailure, showDraftFailure } from "../lib/draftFailures.ts";
import { readDraftText, toDraftText } from "../lib/draftText.ts";
import { chooseSignature, useMailSignature } from "../lib/mailSignature.ts";
import type { FailureNotice } from "../lib/notices.ts";
import { readShownList } from "../lib/rowNotices.ts";
import type { AgentDraftDetailView, InboxItem, NavSection } from "../lib/workspaceTypes.ts";
import { AgentDraftBody } from "./AgentDraftBody.tsx";
import { AgentReactionBody } from "./AgentReactionBody.tsx";
import { DraftConversationEntry } from "./DraftConversationEntry.tsx";
import { IconTooltip } from "./ui/icon-tooltip.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

const SAVE_LIMIT_MS = 5000;
const NOT_SAVED = "A change was not saved. Check the draft and approve it again";
const CHANGED = "This draft changed in another window. Check it and approve it again";

/** Whether a change was saved, or nothing when there is no answer in time. */
function isSavedInTime(saving: Promise<boolean>): Promise<boolean | undefined> {
  const limit = new Promise<undefined>((resolve) => {
    setTimeout(() => resolve(undefined), SAVE_LIMIT_MS);
  });
  return Promise.race([saving, limit]);
}

interface AgentDraftPaneProps {
  readonly revision: number;
  readonly item: InboxItem;
  readonly draft: AgentDraftDetailView | undefined;
  readonly allowSend: boolean;
  readonly onEnableSend: () => void;
  readonly onUpdateDraft: (patch: DraftPatch) => Promise<boolean>;
  readonly onDiscard: (id: string) => void;
  readonly onApproveDraft: (input: ApproveDraftInput) => Promise<DraftApproval>;
  readonly onNavigateCitation: (section: NavSection, inboxId?: string, channelId?: string) => void;
}

function useMountedRef() {
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  return mountedRef;
}

/**
 * Why a draft was not approved, said in the draft, or with its name once that is off screen. A
 * failure that can be reported stays along the bottom of the window when the draft is left.
 */
function useDraftFailure(mountedRef: RefObject<boolean>, item: InboxItem) {
  const [failure, setFailure] = useState<FailureNotice>();
  const unexplainedRef = useRef<FailureNotice>(undefined);
  const itemRef = useRef(item);
  useEffect(() => {
    itemRef.current = item;
  }, [item]);
  const sayInDraft = (notice: FailureNotice) => {
    if (!mountedRef.current) {
      showDraftFailure(item, notice);
      return;
    }
    setFailure(notice);
    unexplainedRef.current = notice.report === undefined ? undefined : notice;
  };
  const forgetFailure = () => {
    setFailure(undefined);
    unexplainedRef.current = undefined;
    hideDraftFailure(item.id);
  };
  useEffect(
    () => () => {
      const notice = unexplainedRef.current;
      if (notice !== undefined) moveDraftFailure(itemRef.current, notice);
    },
    [],
  );
  return { failure, forgetFailure, sayInDraft };
}

interface DraftApprovalOptions {
  readonly item: InboxItem;
  readonly draft: AgentDraftDetailView | undefined;
  readonly onUpdateDraft: AgentDraftPaneProps["onUpdateDraft"];
  readonly onApproveDraft: AgentDraftPaneProps["onApproveDraft"];
}

/** The text of a draft as it is, or as it was typed over here. */
function useTypedDraft(draft: AgentDraftDetailView | undefined, snippet: string) {
  const [typedText, setTypedText] = useState<string>();
  const [typedWritten, setTypedWritten] = useState<WrittenText | null>();
  const shownText = typedText ?? draft?.closingText ?? snippet;
  const activeWritten =
    typedWritten === undefined ? draft?.closingWritten : (typedWritten ?? undefined);
  const written = useMemo(
    () => activeWritten ?? readDraftText({ text: shownText }, "plain"),
    [activeWritten, shownText],
  );
  const changeText = (next: WrittenText) => {
    const typed = toDraftText(next);
    setTypedWritten(typed.written ?? null);
    setTypedText(typed.text);
    return typed;
  };
  const forgetTyping = () => {
    setTypedText(undefined);
    setTypedWritten(undefined);
  };
  return { shownText, activeWritten, written, changeText, forgetTyping };
}

/** The text of a draft and its approval, which waits until every change made here is saved. */
function useDraftApproval(options: DraftApprovalOptions) {
  const { item, draft, onUpdateDraft, onApproveDraft } = options;
  const { id: inboxId, snippet } = item;
  const { shownText, activeWritten, written, changeText, forgetTyping } = useTypedDraft(
    draft,
    snippet,
  );
  const [isApproving, setIsApproving] = useState(false);
  const mountedRef = useMountedRef();
  const { failure, forgetFailure, sayInDraft } = useDraftFailure(mountedRef, item);
  const textSave = useRef<Promise<boolean>>(undefined);
  const [otherSaves] = useState(() => new Map<string, Promise<boolean>>());
  const save = (patch: DraftPatch) => {
    const saving = onUpdateDraft(patch);
    if (patch.closingText === undefined) otherSaves.set(JSON.stringify(patch), saving);
    else textSave.current = saving;
  };
  const changeWritten = (next: WrittenText) => {
    const { text, written: nextWritten } = changeText(next);
    save({ inboxId, closingText: text, closingWritten: nextWritten ?? null });
  };
  const saveText = async () => {
    if (textSave.current === undefined || (await isSavedInTime(textSave.current))) return true;
    save({ inboxId, closingText: shownText, closingWritten: activeWritten ?? null });
    return isSavedInTime(textSave.current);
  };
  const saveOther = async ([change, saving]: readonly [string, Promise<boolean>]) => {
    const isSaved = await isSavedInTime(saving);
    if (isSaved !== undefined) otherSaves.delete(change);
    return isSaved;
  };
  const approve = async (withSignature?: boolean) => {
    const list = readShownList(inboxId);
    setIsApproving(true);
    forgetFailure();
    const saves = await Promise.all([saveText(), ...[...otherSaves].map(saveOther)]);
    if (saves.some((isSaved) => isSaved !== true)) {
      sayInDraft({ text: NOT_SAVED });
      setIsApproving(false);
      return;
    }
    const approval = await onApproveDraft({
      inboxId,
      shownText,
      withSignature,
      closingWritten: activeWritten,
      shouldOpen: mountedRef.current,
      list,
    });
    if (approval.state === "failed") sayInDraft(approval.failure);
    if (approval.state === "changed") {
      forgetTyping();
      sayInDraft({ text: CHANGED });
    }
    setIsApproving(false);
  };
  return { written, isApproving, failure, forgetFailure, save, changeWritten, approve };
}

/** Says what keeps a draft from being approved, or nothing when it can go out. */
function findApprovalProblem(
  draft: AgentDraftDetailView | undefined,
  hasUnverifiedClaim: boolean,
): string | undefined {
  if (draft === undefined) return "This draft is no longer waiting for approval";
  if (draft.isAgentRevoked) return "The connection that wrote this was revoked";
  if (hasUnverifiedClaim) return "Remove unverified claim to enable approval";
  const hasRecipient = draft.toRecipients.some(({ email }) => email.trim().length > 0);
  return draft.kind === "chat" || hasRecipient ? undefined : "Add a recipient to approve";
}

function DraftPaneHeader(props: {
  readonly item: InboxItem;
  readonly draft: AgentDraftDetailView | undefined;
  readonly onDiscard: () => void;
}) {
  const { item, draft } = props;
  const title =
    draft?.kind === "chat" ? (draft.channelName ?? draft.subject) : (draft?.subject ?? item.title);
  const chatWorkspace = draft?.kind === "chat" ? draft.accountAddress || item.account : undefined;
  const agentClient = draft?.agentClient ?? item.agentClient ?? "Claude Desktop";
  return (
    <header className="airdust-drag-region flex h-[54px] shrink-0 items-center gap-2.5 border-b border-hairline pr-[18px] pl-6">
      <SourceBrandIcon kind="claude" size={14} />
      <h2
        title={title}
        className="min-w-0 truncate text-[18px] leading-6 font-[650] tracking-[-0.02em] text-ink"
      >
        {title}
      </h2>
      {chatWorkspace !== undefined && chatWorkspace !== "" && (
        <span title={chatWorkspace} className="min-w-0 truncate text-[13px] text-ink-muted">
          · {chatWorkspace}
        </span>
      )}
      <span className="shrink-0 text-[13px] text-ink-muted">Drafted by {agentClient}</span>
      {draft !== undefined && (
        <span className="ml-auto shrink-0">
          <IconTooltip label="Discard draft">
            <button
              type="button"
              onClick={props.onDiscard}
              aria-label="Discard draft"
              className="airdust-press inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[8px] text-[var(--toolbar-icon)] hover:bg-surface-selected hover:text-danger"
            >
              <Trash2 size={17} strokeWidth={1.6} aria-hidden="true" />
            </button>
          </IconTooltip>
        </span>
      )}
    </header>
  );
}

/** Shows an agent draft reply inline over the message it answers, ready to edit, discard or send. */
export function AgentDraftPane({
  revision,
  item,
  draft,
  allowSend,
  onEnableSend,
  onUpdateDraft,
  onDiscard,
  onApproveDraft,
  onNavigateCitation,
}: AgentDraftPaneProps) {
  const approval = useDraftApproval({ item, draft, onUpdateDraft, onApproveDraft });
  const { written, isApproving, failure, save, changeWritten, approve } = approval;
  const [pickedSignature, setPickedSignature] = useState<boolean>();
  const withSignature = pickedSignature ?? draft?.withSignature;
  const signature = useMailSignature(draft?.kind === "mail" ? draft.accountId : undefined);
  const activeClaims = (draft?.claims ?? []).filter((c) => !c.removed);
  const problem = findApprovalProblem(draft, activeClaims.length > 0);
  const changeSignature = (next: boolean) => {
    setPickedSignature(next);
    save({ inboxId: item.id, withSignature: next });
  };

  const discard = () => {
    approval.forgetFailure();
    onDiscard(item.id);
  };

  return (
    <main className="airdust-sheet-canvas flex min-w-0 flex-col overflow-hidden">
      <DraftPaneHeader item={item} draft={draft} onDiscard={discard} />

      <div className="min-h-0 flex-1 overflow-y-auto">
        {draft === undefined ? (
          <p className="px-6 pt-6 text-[14px] text-ink-muted">
            This draft is no longer waiting for approval.
          </p>
        ) : (
          <DraftConversationEntry
            inboxId={item.id}
            draft={draft}
            onNavigateCitation={onNavigateCitation}
          />
        )}
      </div>

      {draft?.reaction !== undefined && (
        <AgentReactionBody
          revision={revision}
          draft={draft}
          reaction={draft.reaction}
          allowSend={allowSend}
          isApproving={isApproving}
          failure={failure}
          problem={problem}
          onEnableSend={onEnableSend}
          onDiscard={discard}
          onApprove={() => void approve()}
        />
      )}
      {draft !== undefined && draft.reaction === undefined && (
        <AgentDraftBody
          inboxId={item.id}
          draft={draft}
          isLocked={draft.isAgentRevoked || isApproving}
          allowSend={allowSend}
          isApproving={isApproving}
          failure={failure}
          problem={problem}
          written={written}
          signature={signature}
          withSignature={withSignature}
          activeClaims={activeClaims}
          onChangeWritten={changeWritten}
          onChangeSignature={changeSignature}
          onUpdateDraft={save}
          onEnableSend={onEnableSend}
          onDiscard={discard}
          onApprove={() =>
            void approve(
              draft.kind === "mail" ? chooseSignature(signature, withSignature) : undefined,
            )
          }
          onNavigateCitation={onNavigateCitation}
        />
      )}
    </main>
  );
}
