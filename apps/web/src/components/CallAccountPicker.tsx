import { CircleUserRound } from "lucide-react";

import type { AccountSummary } from "@airdust/contracts";

import { CallDevicePicker } from "./CallDevicePicker.tsx";

/** Chooses whom to join as. Only shown when nothing says which of several accounts is meant. */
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
      label="Join as"
      Icon={CircleUserRound}
      devices={{ choices, usual: choices[0] }}
      chosenId={props.chosen?.id}
      onChoose={(account) => props.onChoose(account.id)}
    />
  );
}
