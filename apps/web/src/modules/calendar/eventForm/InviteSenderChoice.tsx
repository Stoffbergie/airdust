import type { MailCalendarView } from "@airdust/contracts";

import { Icon } from "../../../ui/icons/icon.tsx";
import { PopMenu } from "../../../ui/popups/pop-menu.tsx";

/** From which address the invites are mailed, where the calendar has none of its own. */
export function InviteSenderChoice(props: {
  readonly choices: MailCalendarView["choices"];
  readonly chosenId: string | undefined;
  readonly isLocked?: boolean | undefined;
  readonly onChoose: (mailAccountId: string) => void;
}) {
  const { choices, chosenId } = props;
  const chosen = choices.find(({ mailAccountId }) => mailAccountId === chosenId);
  return (
    <span className="flex basis-full">
      <PopMenu
        label="Invite from"
        align="start"
        trigger={
          <button
            type="button"
            disabled={props.isLocked}
            className={`inline-flex h-8 max-w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-[10px] text-[13.5px] ${chosen === undefined ? "bg-soft px-2.5 text-ink hover:bg-ink/10" : "px-1 text-ink-muted hover:text-ink aria-expanded:text-ink"}`}
          >
            <span className="truncate">
              {chosen === undefined ? "Choose who to invite from" : `Invite from ${chosen.address}`}
            </span>
            <Icon name="chevron-down" size="small" />
          </button>
        }
        items={choices.map(({ mailAccountId, address }) => ({
          type: "item" as const,
          id: mailAccountId,
          label: address,
          isChosen: mailAccountId === chosenId,
          onSelect: () => props.onChoose(mailAccountId),
        }))}
      />
    </span>
  );
}
