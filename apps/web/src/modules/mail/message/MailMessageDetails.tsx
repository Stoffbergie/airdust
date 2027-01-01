import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import { type ReactNode, useState } from "react";

import type { MailPerson, MailThreadMessage } from "@airdust/contracts";
import { parseMailAddresses } from "@airdust/shared/mail/mailAddresses";

import { useDismissOnCover } from "../../../ui/behaviour/dismissMenus.ts";
import { formatFullMoment } from "../../../ui/behaviour/pastTime.ts";
import { Icon } from "../../../ui/icons/icon.tsx";
import { KeptTone } from "../../writing/KeptTone.tsx";
import { describeRecipients } from "./mailPeople.ts";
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

/** The addresses of everyone else on a mail, and where an answer to it goes. */
function listOthers(
  { to, cc, replyTargets }: MailThreadMessage,
  sender: MailPerson,
): ReadonlyArray<string> {
  const others = [sender, ...to, ...cc].filter(({ isMe, email }) => !isMe && email !== "");
  const answered = parseMailAddresses(replyTargets?.reply ?? "").addresses;
  const addresses = [...others.map(({ email }) => email), ...answered.map((one) => one.address)];
  return [...new Set(addresses.map((address) => address.trim().toLowerCase()))];
}

const LABEL =
  "-ml-1.5 flex w-fit max-w-full items-center gap-1 rounded-[7px] px-1.5 text-[13px] leading-[22px] text-ink-muted";

function RecipientsLabel({ message }: { readonly message: MailThreadMessage }) {
  return (
    <>
      <span className="truncate">{describeRecipients(message)}</span>
      <Icon name="chevron-down" size="tiny" />
    </>
  );
}

/** Says who a mail went to, and opens everyone on it with their address, the date and account. */
export function MailMessageDetails(props: {
  readonly message: MailThreadMessage;
  readonly accountId: string;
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
        className="airdust-no-drag airdust-popover-enter airdust-pop z-[70] max-h-[var(--available-height)] w-[390px] overflow-y-auto overscroll-contain py-2.5 pr-2 pl-4 text-[14px] leading-5 outline-none"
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
        <div className="pt-2 pr-2 empty:hidden">
          <KeptTone receivers={listOthers(message, sender)} accountId={props.accountId} />
        </div>
      </PopoverContent>
    </Popover>
  );
}
