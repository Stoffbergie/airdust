import { CircleUserRound } from "lucide-react";

import type { AccountSummary } from "@airdust/contracts";

import { CallDevicePicker } from "./CallDevicePicker.tsx";

/**
 * Chooses whom to join as. Shown whenever there are several accounts, with nobody chosen when it is
 * not certain which one is meant.
 */
export function CallAccountPicker(props: {
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly chosen: AccountSummary | undefined;
  readonly onChoose: (accountId: string) => void;
}) {
  const choices = props.accounts.map(({ id, address, label }) => {
    const isOnlyOne = props.accounts.every((other) => other.id === id || other.address !== address);
    return { id, name: isOnlyOne && address !== "" ? address : label };
  });
  return (
    <CallDevicePicker
      label={props.chosen === undefined ? "Choose who to join as" : "Join as"}
      Icon={CircleUserRound}
      devices={{ choices, usual: undefined }}
      chosenId={props.chosen?.id}
      isWide
      isUnanswered={props.chosen === undefined}
      onChoose={(account) => props.onChoose(account.id)}
    />
  );
}
