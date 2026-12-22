import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import { toast } from "@ui-sdk/react/toast";
import { Copy } from "lucide-react";
import type { ReactNode } from "react";

interface MailSenderDetailsPopoverProps {
  readonly trigger: ReactNode;
  readonly fromName: string;
  readonly fromEmail?: string | undefined;
  readonly toList: ReadonlyArray<string>;
  readonly ccList?: ReadonlyArray<string> | undefined;
  readonly dateLabel?: string | undefined;
  readonly accountLabel?: string | undefined;
}

function DetailRow(props: {
  readonly label: string;
  readonly value: string;
  readonly copyValue?: string | undefined;
}) {
  return (
    <div className="flex items-start gap-2.5 text-[12px]">
      <span className="w-14 shrink-0 text-right font-medium text-ink-muted">{props.label}</span>
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere] text-ink">{props.value}</span>
      {props.copyValue !== undefined && props.copyValue.length > 0 && (
        <button
          type="button"
          aria-label={`Copy ${props.label}`}
          onClick={() => {
            void navigator.clipboard
              .writeText(props.copyValue ?? "")
              .then(() => toast(`Copied ${props.copyValue}`))
              .catch(() => toast(props.copyValue ?? ""));
          }}
          className="inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-[4px] text-ink-muted hover:bg-surface-hover hover:text-ink"
        >
          <Copy size={11} />
        </button>
      )}
    </div>
  );
}

/** Interactive popover displaying full From, To, CC, Date, and Account metadata on click. */
export function MailSenderDetailsPopover(props: MailSenderDetailsPopoverProps) {
  const fromDisplay =
    props.fromEmail !== undefined &&
    props.fromEmail.length > 0 &&
    props.fromEmail.toLowerCase() !== props.fromName.toLowerCase()
      ? `${props.fromName} <${props.fromEmail}>`
      : props.fromEmail || props.fromName;

  return (
    <Popover>
      <PopoverTrigger className="inline-flex max-w-full min-w-0 cursor-pointer items-center rounded-[5px] text-left transition-colors hover:text-ink hover:underline">
        {props.trigger}
      </PopoverTrigger>
      <PopoverContent
        side="bottom"
        align="start"
        sideOffset={6}
        collisionPadding={12}
        className="airdust-no-drag airdust-popover-enter z-[70] w-[340px] space-y-2 rounded-[11px] border border-hairline bg-[var(--sheet-canvas)] p-3.5 text-ink shadow-[var(--shadow-popover)] outline-none"
      >
        <DetailRow label="From" value={fromDisplay} copyValue={props.fromEmail ?? props.fromName} />
        {props.toList.length > 0 && (
          <DetailRow
            label="To"
            value={props.toList.join(", ")}
            copyValue={props.toList.join(", ")}
          />
        )}
        {props.ccList !== undefined && props.ccList.length > 0 && (
          <DetailRow
            label="CC"
            value={props.ccList.join(", ")}
            copyValue={props.ccList.join(", ")}
          />
        )}
        {props.dateLabel !== undefined && props.dateLabel.length > 0 && (
          <DetailRow label="Date" value={props.dateLabel} />
        )}
        {props.accountLabel !== undefined && props.accountLabel.length > 0 && (
          <DetailRow label="Account" value={props.accountLabel} />
        )}
      </PopoverContent>
    </Popover>
  );
}
