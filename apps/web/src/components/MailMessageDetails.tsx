import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import { ChevronDown } from "lucide-react";
import { type ReactNode, useState } from "react";

import type { MailThreadMessage } from "@airdust/contracts";

import { useDismissOnCover } from "../lib/dismissMenus.ts";
import { describeRecipients } from "../lib/mailPeople.ts";
import { formatFullMoment } from "../lib/pastTime.ts";
import { MailPeople } from "./MailPeople.tsx";

function DetailRow(props: { readonly label: string; readonly children: ReactNode }) {
  return (
    <>
      <dt className="py-1.5 text-ink-muted">{props.label}</dt>
      <dd className="min-w-0">{props.children}</dd>
    </>
  );
}

function DetailText({ children }: { readonly children: ReactNode }) {
  return (
    <span className="block px-2 py-1.5 [overflow-wrap:anywhere] break-words text-ink">
      {children}
    </span>
  );
}

const LABEL =
  "mb-0.5 -ml-1.5 inline-flex max-w-full items-center gap-1 rounded-[7px] px-1.5 text-[13px] leading-[22px] text-ink-muted";

function RecipientsLabel({ message }: { readonly message: MailThreadMessage }) {
  return (
    <>
      <span className="truncate">{describeRecipients(message)}</span>
      <ChevronDown size={12} strokeWidth={2.4} aria-hidden="true" className="shrink-0" />
    </>
  );
}

/** Says who a mail went to, and opens everyone on it with their address, the date and account. */
export function MailMessageDetails(props: {
  readonly message: MailThreadMessage;
  readonly accountAddress: string;
  /** Whether it can be opened, which only a mail that is close to the screen has to. */
  readonly isReady: boolean;
}) {
  const { message } = props;
  const [isOpen, setIsOpen] = useState(false);
  useDismissOnCover(isOpen, () => setIsOpen(false));
  if (!props.isReady) {
    return (
      <span className={LABEL}>
        <RecipientsLabel message={message} />
      </span>
    );
  }
  const sender = {
    name: message.senderName || message.senderEmail,
    email: message.senderEmail,
    initials: message.initials,
    isMe: message.isOwn,
  };
  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger
        className={`${LABEL} cursor-pointer hover:bg-surface-selected aria-expanded:bg-surface-selected`}
      >
        <RecipientsLabel message={message} />
      </PopoverTrigger>
      <PopoverContent
        side="bottom"
        align="start"
        sideOffset={2}
        collisionPadding={12}
        aria-label="Who got this mail"
        className="airdust-no-drag airdust-popover-enter z-[70] max-h-[var(--available-height)] w-[390px] overflow-y-auto overscroll-contain rounded-[14px] border border-hairline bg-[var(--sheet-canvas)] py-2.5 pr-2 pl-4 text-[14px] leading-5 text-ink shadow-[var(--shadow-popover)] outline-none"
      >
        <dl className="grid grid-cols-[62px_minmax(0,1fr)]">
          <DetailRow label="From">
            <MailPeople people={[sender]} />
          </DetailRow>
          {message.to.length > 0 && (
            <DetailRow label="To">
              <MailPeople people={message.to} />
            </DetailRow>
          )}
          {message.cc.length > 0 && (
            <DetailRow label="Cc">
              <MailPeople people={message.cc} />
            </DetailRow>
          )}
          <DetailRow label="Date">
            <DetailText>{formatFullMoment(message.createdAt)}</DetailText>
          </DetailRow>
          <DetailRow label="Account">
            <DetailText>{props.accountAddress}</DetailText>
          </DetailRow>
        </dl>
      </PopoverContent>
    </Popover>
  );
}
