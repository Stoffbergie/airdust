import type { OwnPresenceAccount, OwnStatus } from "@airdust/contracts";

import { CloseButton } from "../../ui/controls/close-button.tsx";
import { SourceBrandIcon } from "../../ui/icons/source-brand-icon.tsx";
import { parseDateKey } from "../calendar/times/calendarDates.ts";
import { PresenceDot } from "./PresenceDot.tsx";

const CARD_CLASS = "rounded-[12px] bg-soft px-4 py-3 text-[13.5px] leading-[20px]";

/** Shows what others see and get while the owner is away. */
export function OutOfOfficePreview(props: {
  readonly accounts: ReadonlyArray<OwnPresenceAccount>;
  readonly backDay: string;
  /** The status that is still on when the time away starts, which Slack goes on showing. */
  readonly status: OwnStatus | undefined;
  /** Whether that status ends while the owner is still away. */
  readonly isStatusOverFirst: boolean;
  readonly message: string;
  readonly onClose: () => void;
}) {
  const { day, monthName } = parseDateKey(props.backDay);
  const { status, isStatusOverFirst } = props;
  const awayLine = `🌴 Out of office until ${String(day)} ${monthName}`;
  const statusLine = status === undefined ? awayLine : `${status.emoji} ${status.text}`;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto px-6 pt-[64px] pb-6">
      <span className="absolute top-5 right-5">
        <CloseButton label="Close" onClick={props.onClose} />
      </span>
      <h3 className="text-[13px] text-ink-muted">What others see</h3>
      {props.accounts.length === 0 && (
        <p className={`${CARD_CLASS} text-ink-muted`}>Nothing yet. Choose an account.</p>
      )}
      {props.accounts.map(({ accountId, source, label }) => (
        <div key={accountId} className={CARD_CLASS}>
          <div className="flex items-center gap-2.5">
            <PresenceDot shows={source === "slack" ? "online" : "outOfOffice"} />
            <span className="min-w-0 flex-1 truncate font-semibold">{label}</span>
            <SourceBrandIcon kind={source} size={17} />
          </div>
          {source === "slack" ? (
            <>
              <p className="pt-1 text-ink-secondary">{statusLine}</p>
              {status !== undefined && isStatusOverFirst && (
                <p className="text-ink-secondary">Then {awayLine}</p>
              )}
            </>
          ) : (
            <>
              <p className="pt-1 text-[light-dark(#5b3fb0,#b9a3fb)]">Out of office</p>
              <p className="text-ink-secondary">
                Back on {String(day)} {monthName}
              </p>
            </>
          )}
        </div>
      ))}
      <h3 className="pt-3 text-[13px] text-ink-muted">When they write to you</h3>
      <p className={`${CARD_CLASS} break-words whitespace-pre-wrap`}>{props.message}</p>
      <p className="text-[12.5px] text-ink-muted">
        Each person gets it once. Your Outlook settings say who outside the company does.
      </p>
    </div>
  );
}
