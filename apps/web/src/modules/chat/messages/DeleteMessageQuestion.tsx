import { type RefObject, useEffect, useRef, useState } from "react";

import { focusOnShow } from "../../../ui/behaviour/focusOnShow.ts";
import { describeFailure, type FailureNotice, showFailureNotice } from "../../../window/notices.ts";
import { deleteMessage } from "./messageDeletions.ts";
import { useIsShownRef } from "./useIsShownRef.ts";

const NOTE_ACTION =
  "cursor-pointer font-semibold not-aria-disabled:hover:underline aria-disabled:cursor-default aria-disabled:opacity-45";

const NOT_DELETED = "The message was not deleted.";

/** Deletes the message, and says why it is still there in the question or, once that is gone, below. */
function useDeleteMessage(itemId: string, onDeleted: () => void) {
  const isShownRef = useIsShownRef();
  const [isBusy, setIsBusy] = useState(false);
  const [problem, setProblem] = useState<FailureNotice>();
  const askToDelete = async () => {
    setIsBusy(true);
    setProblem(undefined);
    try {
      await deleteMessage(itemId);
      onDeleted();
    } catch (err) {
      setIsBusy(false);
      const notice = describeFailure(err, NOT_DELETED);
      if (isShownRef.current) setProblem(notice);
      else showFailureNotice(notice);
    }
  };
  return { askToDelete, isBusy, problem };
}

/** Asks once more under the message. It stays, and says why, when the message is still there. */
export function DeleteMessageQuestion(props: {
  readonly itemId: string;
  /** True while the message is gone from the window, for as long as nothing says otherwise. */
  readonly isHidden: boolean;
  /** Gets the focus back, unless the person is already somewhere else. */
  readonly openedFromRef: RefObject<HTMLButtonElement | null>;
  readonly onClose: () => void;
}) {
  const questionRef = useRef<HTMLDivElement>(null);
  const onClose = () => {
    if (questionRef.current?.contains(document.activeElement) === true) {
      props.openedFromRef.current?.focus();
    }
    props.onClose();
  };
  const { askToDelete, isBusy, problem } = useDeleteMessage(props.itemId, onClose);
  const deleteButtonRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const isNowhere = document.activeElement === document.body;
    if (problem !== undefined && isNowhere) deleteButtonRef.current?.focus();
  }, [problem]);
  return (
    <div
      ref={questionRef}
      role="group"
      hidden={props.isHidden}
      aria-label="Delete this message?"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        if (!isBusy) onClose();
      }}
      className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[12.5px] leading-5 text-ink-muted"
    >
      <span role={problem === undefined ? undefined : "alert"}>
        {problem?.text ?? "Delete this message?"}
      </span>
      <button
        ref={deleteButtonRef}
        type="button"
        aria-disabled={isBusy}
        onClick={(event) => {
          if (!isBusy && event.detail < 2) void askToDelete();
        }}
        className={`${NOTE_ACTION} text-danger`}
      >
        {problem === undefined ? "Delete" : "Try again"}
      </button>
      <button
        ref={focusOnShow}
        type="button"
        aria-disabled={isBusy}
        onClick={() => {
          if (!isBusy) onClose();
        }}
        className={`${NOTE_ACTION} text-ink`}
      >
        Cancel
      </button>
      {problem?.report !== undefined && (
        <button
          type="button"
          data-notice-action
          onClick={problem.report}
          className={`${NOTE_ACTION} text-ink`}
        >
          Report
        </button>
      )}
    </div>
  );
}
