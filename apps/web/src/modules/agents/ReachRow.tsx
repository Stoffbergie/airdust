import { useState } from "react";

import type { AgentChange, AgentRights } from "@airdust/contracts";

import { IconButton } from "../../ui/controls/icon-button.tsx";
import { SoftChoices } from "../../ui/controls/soft-choices.tsx";
import { AccountGroupIcon, AppIcon } from "../../ui/icons/account-icons.tsx";
import { Icon } from "../../ui/icons/icon.tsx";
import type { AccountSummary } from "../../workspace/workspaceTypes.ts";
import { type AccountGroup, isSideCalendar } from "../accounts/accountGroups.ts";
import {
  changeReach,
  describeParts,
  findOpen,
  findSharedReach,
  namePart,
  offerReach,
  type ReachLimits,
} from "./agentReach.ts";
import { ReachAccount } from "./ReachAccount.tsx";

export interface ReachProps {
  readonly rights: AgentRights;
  readonly isDisabled: boolean;
  /** What is being asked for, when nothing outside of that can be chosen. */
  readonly limits?: ReachLimits | undefined;
  readonly onChange: (change: AgentChange) => void;
}

/** One choice for how far an agent gets in these accounts. */
function ReachChoice(
  props: ReachProps & {
    readonly name: string;
    readonly accounts: ReadonlyArray<AccountSummary>;
  },
) {
  const { rights, accounts } = props;
  const choices = offerReach(rights, accounts, props.limits);
  return (
    <SoftChoices
      label={props.name}
      value={findSharedReach(rights, accounts)}
      options={choices}
      isDisabled={props.isDisabled}
      onChange={(id) => {
        const chosen = choices.find((choice) => choice.id === id);
        if (chosen !== undefined)
          props.onChange(changeReach(rights, accounts, chosen.id, props.limits));
      }}
    />
  );
}

/** Tells a part from others that have the same name. */
function readOrigin(account: AccountSummary, siblings: ReadonlyArray<AccountSummary>, of: string) {
  if (account.source === "calendar")
    return of.startsWith(account.label) ? undefined : account.label;
  const isOnly = siblings.filter(({ source }) => source === account.source).length === 1;
  return isOnly ? undefined : account.displayName;
}

function PartRow(
  props: ReachProps & {
    readonly account: AccountSummary;
    readonly siblings: ReadonlyArray<AccountSummary>;
    readonly of: string;
  },
) {
  const { account } = props;
  const name = namePart(account);
  const isCalendar = account.source === "calendar";
  const origin = readOrigin(account, props.siblings, props.of);
  const kind = isCalendar ? "Calendar" : undefined;
  const notes = [
    kind,
    origin,
    account.isPersonal ? "Private" : undefined,
    account.enabled ? undefined : "Switched off in Airdust",
  ];
  return (
    <div className="flex min-h-10 flex-wrap items-center gap-x-3 pr-[38px] pl-9 text-[14px] leading-5">
      <span className="flex w-5 shrink-0 justify-center">
        <AppIcon source={account.source} size={20} />
      </span>
      <span className="flex min-w-[140px] flex-1 items-baseline gap-2.5">
        <span className="truncate font-medium text-ink">{name}</span>
        <span className="truncate text-[13.5px] text-ink-muted">
          {notes.filter((note) => note !== undefined).join(" · ")}
        </span>
      </span>
      <span className="ml-auto shrink-0">
        <ReachChoice
          {...props}
          name={[`${name} of ${props.of}`, ...(origin === undefined ? [] : [origin])].join(", ")}
          accounts={[account]}
        />
      </span>
    </div>
  );
}

function SideCalendars(props: ReachProps & { readonly calendars: ReadonlyArray<AccountSummary> }) {
  const { calendars, rights } = props;
  const [isOpen, setIsOpen] = useState(false);
  const chevron = isOpen ? "chevron-down" : "chevron-right";
  const openCount = findOpen(rights, calendars).length;
  const total = calendars.length === 1 ? "1 calendar" : `${String(calendars.length)} calendars`;
  const state = openCount === 0 ? "off" : `${String(openCount)} on`;
  return (
    <>
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setIsOpen(!isOpen)}
        className="flex h-10 cursor-pointer items-center gap-3 rounded-[9px] pr-2 pl-9 text-[14px] text-ink-muted hover:text-ink"
      >
        <span className="flex w-5 shrink-0 justify-center">
          <Icon name={chevron} />
        </span>
        Birthdays and holidays, {total}, {state}
      </button>
      {isOpen &&
        calendars.map((account) => (
          <PartRow
            key={account.id}
            {...props}
            account={account}
            siblings={calendars}
            of="Birthdays and holidays"
          />
        ))}
    </>
  );
}

/** An account with one choice for all of it and, once opened, one for each part. */
export function ReachRow(props: ReachProps & { readonly group: AccountGroup }) {
  const { group, rights } = props;
  const [isOpen, setIsOpen] = useState(false);
  const { accounts, name, address } = group;
  const fullName = address === undefined ? name : `${name}, ${address}`;
  const usual = accounts.filter((account) => !isSideCalendar(account));
  const calendars = usual.length === 0 ? [] : accounts.filter(isSideCalendar);
  const parts = usual.length === 0 ? accounts : usual;
  const isPrivate = accounts.every(({ isPersonal }) => isPersonal);
  const isPartlyPrivate = !isPrivate && accounts.some(({ isPersonal }) => isPersonal);
  const open = findOpen(rights, accounts);
  const isOff = (open.length > 0 ? open : accounts).every(({ enabled }) => !enabled);
  const details = [
    describeParts(group, rights),
    isPrivate ? "Private" : undefined,
    isPartlyPrivate ? "Partly private" : undefined,
    isOff ? "Switched off in Airdust" : undefined,
    address,
  ];
  const chevron = isOpen ? "chevron-down" : "chevron-right";
  return (
    <div className="border-b border-hairline">
      <ReachAccount
        icon={<AccountGroupIcon group={group} />}
        name={name}
        detail={details.filter((detail) => detail !== undefined).join(" · ")}
        choice={<ReachChoice {...props} name={fullName} accounts={accounts} />}
        toggle={
          accounts.length > 1 && (
            <IconButton
              label={isOpen ? `Hide the parts of ${name}` : `Show the parts of ${name}`}
              aria-expanded={isOpen}
              onClick={() => setIsOpen(!isOpen)}
            >
              <Icon name={chevron} />
            </IconButton>
          )
        }
      />
      {isOpen && (
        <div className="flex flex-col pb-2.5">
          {parts.map((account) => (
            <PartRow key={account.id} {...props} account={account} siblings={parts} of={fullName} />
          ))}
          {calendars.length > 0 && <SideCalendars {...props} calendars={calendars} />}
        </div>
      )}
    </div>
  );
}
