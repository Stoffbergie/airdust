import { ActionButton } from "../../../ui/controls/action-button.tsx";
import type { FailureNotice } from "../../../window/notices.ts";

const QUIET =
  "airdust-press h-[34px] shrink-0 cursor-pointer rounded-[9px] px-3.5 text-[14px] font-medium text-ink-secondary hover:bg-surface-selected hover:text-ink";

/**
 * Discards, asks for changes to, or approves a draft. Says beside that why it was not approved just
 * now.
 */
export function DraftComposerActions(props: {
  readonly isRevoked: boolean;
  readonly canApprove: boolean;
  /** What approving this draft does. */
  readonly approveLabel: string;
  readonly failure: FailureNotice | undefined;
  /** Opens the field for changes. Nothing when it is open, or nobody can make them. */
  readonly onAskForChanges: (() => void) | undefined;
  readonly onDiscard: () => void;
  readonly onApprove: () => void;
}) {
  const { failure } = props;
  const isFault = failure?.report !== undefined;
  return (
    <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5">
      {failure !== undefined && (
        <span
          role="alert"
          className={`mr-1.5 min-w-0 text-[13px] leading-[17px] ${isFault ? "text-danger" : "text-ink-muted"}`}
        >
          {failure.text}
        </span>
      )}
      {isFault ? (
        <ActionButton tone="soft" data-notice-action onClick={failure.report}>
          Report
        </ActionButton>
      ) : (
        <button type="button" onClick={props.onDiscard} className={QUIET}>
          Discard
        </button>
      )}
      {!props.isRevoked && props.onAskForChanges !== undefined && (
        <button type="button" data-notice-action onClick={props.onAskForChanges} className={QUIET}>
          Ask for changes
        </button>
      )}
      {!props.isRevoked && (
        <button
          type="button"
          disabled={!props.canApprove}
          onClick={props.onApprove}
          className="airdust-press inline-flex h-[34px] shrink-0 cursor-pointer items-center justify-center rounded-full bg-accent px-4 text-[13.5px] font-medium text-accent-fg enabled:hover:bg-accent-deep disabled:cursor-default disabled:opacity-45"
        >
          {isFault ? "Try again" : props.approveLabel}
        </button>
      )}
    </div>
  );
}
