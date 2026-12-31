import { CircleUserRound } from "lucide-react";

import type { AccountSummary } from "@airdust/contracts";

import { CallDevicePicker } from "./CallDevicePicker.tsx";

const COMPANY_ID_LENGTH = 8;

/** Names an account by what sets it apart, which is only its id for one address in two companies. */
function nameAccount(account: AccountSummary, accounts: ReadonlyArray<AccountSummary>): string {
  const { id, address, label } = account;
  const others = accounts.filter((other) => other.id !== id);
  if (address !== "" && others.every((other) => other.address !== address)) return address;
  if (others.every((other) => other.label !== label)) return label;
  const [, company = id] = id.split(":");
  return `${label} (${company.slice(0, COMPANY_ID_LENGTH)})`;
}

/** Names the account that certainly joins, when there are others it could have been. */
export function nameCertainAccount(
  account: AccountSummary | undefined,
  accounts: ReadonlyArray<AccountSummary>,
): string | undefined {
  if (account === undefined || accounts.length < 2) return undefined;
  return nameAccount(account, accounts);
}

/**
 * Chooses whom to join as, with nobody chosen at first. Only for when it is not certain which
 * account is meant, as one that is certain could only be changed to a wrong one.
 */
export function CallAccountPicker(props: {
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly chosen: AccountSummary | undefined;
  readonly onChoose: (accountId: string) => void;
}) {
  const choices = props.accounts.map((account) => ({
    id: account.id,
    name: nameAccount(account, props.accounts),
  }));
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
