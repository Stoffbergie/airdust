import type { MeetingSendView } from "@airdust/contracts";

import { ActionButton } from "../../../ui/controls/action-button.tsx";
import { describeTrouble } from "./panelText.ts";

/** Says what did not reach Teams, with what can be done about it. */
export function EventSendTrouble(props: {
  readonly send: MeetingSendView | undefined;
  readonly isBusy: boolean;
  readonly onRetry: (outboxId: string) => void;
  readonly onOpenInCalendar?: (() => void) | undefined;
}) {
  const { send, onOpenInCalendar } = props;
  const trouble = describeTrouble(send);
  if (send === undefined || trouble === undefined) return null;
  const { text, retryLabel, offersCalendar } = trouble;
  return (
    <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-[14px] leading-5 text-ink">
      <p role="status" className="flex basis-full gap-2.5">
        <span
          aria-hidden="true"
          className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-[var(--flag)]"
        />
        {text}
      </p>
      <span className="ml-[18px] flex gap-1.5 empty:hidden">
        {retryLabel !== undefined && (
          <ActionButton
            tone="soft"
            size="sm"
            disabled={props.isBusy}
            onClick={() => props.onRetry(send.outboxId)}
          >
            {retryLabel}
          </ActionButton>
        )}
        {offersCalendar && onOpenInCalendar !== undefined && (
          <ActionButton tone="soft" size="sm" onClick={onOpenInCalendar}>
            Open in Calendar
          </ActionButton>
        )}
      </span>
    </div>
  );
}
