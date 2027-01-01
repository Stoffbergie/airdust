// @effect-diagnostics globalTimers:off
import { type RefObject, useEffect, useRef, useState } from "react";

import type { WrittenText } from "@airdust/contracts";

import type { FailureNotice } from "../../../window/notices.ts";
import { readShownList } from "../../../window/rowNotices.ts";
import type { AgentDraftDetailView } from "../../../workspace/workspaceTypes.ts";
import type { ApproveDraftInput, DraftApproval, DraftPatch } from "./draftActions.ts";
import {
  type DraftRow,
  hideDraftFailure,
  moveDraftFailure,
  showDraftFailure,
} from "./draftFailures.ts";
import { useTypedDraft } from "./useTypedDraft.ts";

const SAVE_LIMIT_MS = 5000;
const NOT_SAVED = "A change was not saved. Check the draft and approve it again";
const CHANGED = "This draft changed in the meantime. Check it and approve it again";

/** Whether a change was saved, or nothing when there is no answer in time. */
function isSavedInTime(saving: Promise<boolean>): Promise<boolean | undefined> {
  const limit = new Promise<undefined>((resolve) => {
    setTimeout(() => resolve(undefined), SAVE_LIMIT_MS);
  });
  return Promise.race([saving, limit]);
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
 * failure that can be reported is said in the next header when the draft is left.
 */
function useDraftFailure(mountedRef: RefObject<boolean>, item: DraftRow) {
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
  readonly item: DraftRow;
  readonly draft: AgentDraftDetailView | undefined;
  readonly onUpdateDraft: (patch: DraftPatch) => Promise<boolean>;
  readonly onApproveDraft: (input: ApproveDraftInput) => Promise<DraftApproval>;
}

/** The text of a draft and its approval, which waits until every change made here is saved. */
export function useDraftApproval(options: DraftApprovalOptions) {
  const { item, draft, onUpdateDraft, onApproveDraft } = options;
  const inboxId = item.id;
  const shownEdits = draft?.agentEdits;
  const typed = useTypedDraft(draft, item.snippet);
  const { shownText, activeWritten, written, changeText, forgetTyping } = typed;
  const [isApproving, setIsApproving] = useState(false);
  const mountedRef = useMountedRef();
  const { failure, forgetFailure, sayInDraft } = useDraftFailure(mountedRef, item);
  const textSave = useRef<Promise<boolean>>(undefined);
  const [otherSaves] = useState(() => new Map<string, Promise<boolean>>());
  const save = (patch: DraftPatch) => {
    const saving = onUpdateDraft(patch);
    const change = patch.senderId === undefined ? JSON.stringify(patch) : "sender";
    if (patch.closingText === undefined) otherSaves.set(change, saving);
    else textSave.current = saving;
  };
  const changeWritten = (next: WrittenText) => {
    const { text, written: nextWritten } = changeText(next);
    save({ inboxId, closingText: text, closingWritten: nextWritten ?? null, shownEdits });
  };
  const saveText = async () => {
    if (textSave.current === undefined || (await isSavedInTime(textSave.current))) return true;
    save({ inboxId, closingText: shownText, closingWritten: activeWritten ?? null, shownEdits });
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
      shownEdits,
      withSignature,
      closingWritten: activeWritten,
      shouldOpen: mountedRef.current,
      list,
      showsAsMessage: draft?.kind === "chat" && draft.reaction === undefined,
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
export function findApprovalProblem(
  draft: AgentDraftDetailView | undefined,
  hasUnverifiedClaim: boolean,
): string | undefined {
  if (draft === undefined) return "This draft is no longer waiting for approval";
  if (draft.isAgentRevoked) return "The connection that wrote this was revoked";
  if (hasUnverifiedClaim) return "Remove unverified claim to enable approval";
  const { senders, senderId } = draft.event ?? {};
  const isSenderKnown =
    senders === undefined || senders.some(({ mailAccountId }) => mailAccountId === senderId);
  if (!isSenderKnown) return "Choose who to invite from";
  const hasRecipient = draft.toRecipients.some(({ email }) => email.trim().length > 0);
  return draft.kind !== "mail" || hasRecipient ? undefined : "Add a recipient to approve";
}
