import { Unplug } from "lucide-react";
import type { ReactNode } from "react";

import type { AgentLevel } from "@airdust/contracts";

import { type AccountGroup, nameApp } from "../lib/accountGroups.ts";
import { type AgentRowPlace, ROW_CLASSES } from "../lib/agentRows.ts";
import type { AccountSummary } from "../lib/workspaceTypes.ts";
import { AccountGroupIcon, AppIcon } from "./ui/account-icons.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

type SetAccounts = (accountIds: ReadonlyArray<string>, isAllowed: boolean) => void;

const RIGHT_VERBS: Record<AgentLevel, string> = {
  read: "Read",
  draft: "Write drafts in",
  write: "Send from",
};

function AppButton(props: {
  readonly account: AccountSummary;
  readonly right: AgentLevel;
  readonly groupName: string;
  readonly hasSameApp: boolean;
  readonly isAllowed: boolean;
  readonly isDisabled: boolean;
  readonly onChange: SetAccounts;
}) {
  const { account, isAllowed } = props;
  const baseApp = nameApp(account);
  const app = props.hasSameApp ? `${baseApp}: ${account.displayName}` : baseApp;
  const isOff = !account.enabled;
  const words = [account.isPersonal && "private", isOff && "switched off in Airdust"];
  const describe = (name: string) => [name, ...words].filter((word) => word !== false).join(", ");
  return (
    <button
      type="button"
      aria-pressed={isAllowed}
      aria-label={describe(`${RIGHT_VERBS[props.right]} ${app} of ${props.groupName}`)}
      title={describe(app)}
      disabled={props.isDisabled || (isOff && !isAllowed)}
      onClick={() => props.onChange([account.id], !isAllowed)}
      className={`flex h-[34px] w-[34px] shrink-0 cursor-pointer items-center justify-center rounded-[9px] transition-[opacity,filter] duration-150 enabled:hover:bg-soft enabled:hover:opacity-100 disabled:cursor-default ${
        isAllowed && !isOff ? "" : "opacity-[.38] grayscale"
      }`}
    >
      <AppIcon source={account.source} size={22} />
    </button>
  );
}

function AccountRow(props: {
  readonly place: AgentRowPlace;
  readonly right: AgentLevel;
  readonly icon: ReactNode;
  readonly name: string;
  readonly address: string | undefined;
  readonly apps?: ReactNode;
  readonly isAllowed: boolean;
  readonly isDisabled: boolean;
  readonly onSwitch: (isOn: boolean) => void;
}) {
  const { row, icon } = ROW_CLASSES[props.place];
  const verb = RIGHT_VERBS[props.right];
  const switchLabel =
    props.address === undefined
      ? `${verb} ${props.name}`
      : `${verb} ${props.name} (${props.address})`;
  return (
    <div
      className={`flex items-center border-b border-hairline text-[14.5px] leading-5 last:border-b-0 ${row}`}
    >
      <span className={`flex shrink-0 justify-center ${icon}`}>{props.icon}</span>
      <span className="flex min-w-[100px] flex-1 items-baseline gap-3">
        <span className="truncate font-semibold text-ink">{props.name}</span>
        {props.address !== undefined && (
          <span className="min-w-0 shrink-[2] truncate text-[13.5px] text-ink-muted">
            {props.address}
          </span>
        )}
      </span>
      <span className="mr-[26px] ml-3 flex max-w-[55%] min-w-0 flex-wrap items-center justify-end gap-1 py-1.5">
        {props.apps}
      </span>
      <ToggleSwitch
        size="sm"
        label={switchLabel}
        checked={props.isAllowed}
        disabled={props.isDisabled}
        onChange={props.onSwitch}
      />
    </div>
  );
}

/** The address of an account, or that it is private. Two private ones are told apart by both. */
function describeAddress({ accounts, address }: AccountGroup): string | undefined {
  if (!accounts.every((one) => one.isPersonal)) return address;
  return address === undefined ? "Private" : `Private, ${address}`;
}

/** Each account once: its apps on or off one by one, and a switch for the whole account. */
export function AgentAccounts(props: {
  readonly place: AgentRowPlace;
  readonly right: AgentLevel;
  readonly groups: ReadonlyArray<AccountGroup>;
  readonly allowedIds: ReadonlyArray<string>;
  readonly isDisabled: boolean;
  readonly onChange: SetAccounts;
}) {
  const { place, right, isDisabled, onChange } = props;
  const allowed = new Set<string>(props.allowedIds);
  const shown = props.groups.filter(({ accounts }) =>
    accounts.some(({ id, enabled }) => enabled || allowed.has(id)),
  );
  const known = new Set<string>(
    props.groups.flatMap(({ accounts }) => accounts.map(({ id }) => id)),
  );
  const goneIds = props.allowedIds.filter((id) => !known.has(id));
  if (shown.length === 0 && goneIds.length === 0) {
    return <p className="py-2 text-[14.5px] text-ink-muted">No accounts are set up yet</p>;
  }
  return (
    <>
      {shown.map((group) => {
        const allowedInGroup = group.accounts.filter(({ id }) => allowed.has(id));
        const isAllowed = allowedInGroup.length > 0;
        const toChange = isAllowed ? allowedInGroup : group.accounts.filter((one) => one.enabled);
        return (
          <AccountRow
            key={group.key}
            place={place}
            right={right}
            icon={<AccountGroupIcon group={group} />}
            name={group.name}
            address={describeAddress(group)}
            isAllowed={isAllowed}
            isDisabled={isDisabled}
            onSwitch={(isOn) =>
              onChange(
                toChange.map(({ id }) => id),
                isOn,
              )
            }
            apps={group.accounts.map((account) => (
              <AppButton
                key={account.id}
                account={account}
                right={right}
                groupName={
                  group.address === undefined ? group.name : `${group.name} (${group.address})`
                }
                hasSameApp={group.accounts.some(
                  (other) => other.id !== account.id && other.source === account.source,
                )}
                isAllowed={allowed.has(account.id)}
                isDisabled={isDisabled}
                onChange={onChange}
              />
            ))}
          />
        );
      })}
      {goneIds.map((id) => (
        <AccountRow
          key={id}
          place={place}
          right={right}
          icon={<Unplug size={18} strokeWidth={1.85} className="shrink-0 text-ink-muted" />}
          name="No longer set up"
          address={id}
          isAllowed
          isDisabled={isDisabled}
          onSwitch={(isOn) => onChange([id], isOn)}
        />
      ))}
    </>
  );
}
