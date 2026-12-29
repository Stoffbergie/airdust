import { ChevronDown, ChevronRight, Plus, Unplug } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";

import type { AgentChange, AgentRights } from "@airdust/contracts";
import { AGENT_LEVELS } from "@airdust/shared/agentRights";

import { type AccountGroup, isSideCalendar } from "../lib/accountGroups.ts";
import {
  changeReach,
  describeParts,
  findOpen,
  findSharedReach,
  namePart,
  offerReach,
} from "../lib/agentReach.ts";
import { useKeptFocus } from "../lib/useKeptFocus.ts";
import type { AccountSummary } from "../lib/workspaceTypes.ts";
import { AccountGroupIcon, AppIcon } from "./ui/account-icons.tsx";
import { IconButton } from "./ui/icon-button.tsx";
import { SoftChoices } from "./ui/soft-choices.tsx";

interface ReachProps {
  readonly rights: AgentRights;
  readonly isDisabled: boolean;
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
  const choices = offerReach(rights, accounts);
  return (
    <SoftChoices
      label={props.name}
      value={findSharedReach(rights, accounts)}
      options={choices}
      isDisabled={props.isDisabled}
      onChange={(id) => {
        const chosen = choices.find((choice) => choice.id === id);
        if (chosen !== undefined) props.onChange(changeReach(rights, accounts, chosen.id));
      }}
    />
  );
}

function PartRow(props: ReachProps & { readonly account: AccountSummary; readonly of: string }) {
  const { account } = props;
  const name = namePart(account);
  const isCalendar = account.source === "calendar";
  const origin = isCalendar && !props.of.startsWith(account.label) ? account.label : undefined;
  const notes = [
    isCalendar ? "Calendar" : undefined,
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
  const Chevron = isOpen ? ChevronDown : ChevronRight;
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
          <Chevron size={16} strokeWidth={1.85} />
        </span>
        Birthdays and holidays, {total}, {state}
      </button>
      {isOpen &&
        calendars.map((account) => (
          <PartRow key={account.id} {...props} account={account} of="Birthdays and holidays" />
        ))}
    </>
  );
}

function AccountRow(props: {
  readonly icon: ReactNode;
  readonly name: string;
  readonly detail: string;
  readonly choice: ReactNode;
  readonly toggle?: ReactNode;
}) {
  return (
    <div className="flex min-h-[62px] flex-wrap items-center gap-x-3 py-2">
      <span className="flex w-6 shrink-0 justify-center">{props.icon}</span>
      <span className="min-w-[160px] flex-1 text-[14.5px] leading-5">
        <span className="block truncate font-semibold text-ink">{props.name}</span>
        <span className="block truncate text-[13px] leading-[18px] text-ink-muted">
          {props.detail}
        </span>
      </span>
      <span className="ml-auto flex shrink-0 items-center gap-3">
        {props.choice}
        <span className="flex w-[26px] justify-end">{props.toggle}</span>
      </span>
    </div>
  );
}

/** An account with one choice for all of it and, once opened, one for each part. */
function GroupRow(props: ReachProps & { readonly group: AccountGroup }) {
  const { group, rights } = props;
  const [isOpen, setIsOpen] = useState(false);
  const { accounts, name, address } = group;
  const fullName = address === undefined ? name : `${name}, ${address}`;
  const usual = accounts.filter((account) => !isSideCalendar(account));
  const calendars = usual.length === 0 ? [] : accounts.filter(isSideCalendar);
  const parts = usual.length === 0 ? accounts : usual;
  const isPrivate = accounts.every(({ isPersonal }) => isPersonal);
  const isPartlyPrivate = !isPrivate && accounts.some(({ isPersonal }) => isPersonal);
  const isOff = !accounts.some(({ enabled }) => enabled);
  const details = [
    describeParts(group, rights),
    isPrivate ? "Private" : undefined,
    isPartlyPrivate ? "Partly private" : undefined,
    isOff ? "Switched off in Airdust" : undefined,
    address,
  ];
  const Chevron = isOpen ? ChevronDown : ChevronRight;
  return (
    <div className="border-b border-hairline">
      <AccountRow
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
              <Chevron size={16} strokeWidth={1.85} />
            </IconButton>
          )
        }
      />
      {isOpen && (
        <div className="flex flex-col pb-2.5">
          {parts.map((account) => (
            <PartRow key={account.id} {...props} account={account} of={fullName} />
          ))}
          {calendars.length > 0 && <SideCalendars {...props} calendars={calendars} />}
        </div>
      )}
    </div>
  );
}

function GoneRow(props: ReachProps & { readonly accountId: string }) {
  const { accountId } = props;
  const takeAway = (id: string) => {
    if (id === "off") props.onChange({ right: "read", accountIds: [accountId], enabled: false });
  };
  return (
    <div className="border-b border-hairline">
      <AccountRow
        icon={<Unplug size={18} strokeWidth={1.85} className="text-ink-muted" />}
        name="No longer set up"
        detail={accountId}
        choice={
          <SoftChoices
            label={accountId}
            value="kept"
            options={[
              { id: "off", name: "Off" },
              { id: "kept", name: "Kept" },
            ]}
            isDisabled={props.isDisabled}
            onChange={takeAway}
          />
        }
      />
    </div>
  );
}

/** One choice for everything an agent can see, when changing each by itself would be slow. */
function AllRow(props: ReachProps & { readonly groups: ReadonlyArray<AccountGroup> }) {
  const { rights, groups } = props;
  const open = groups.flatMap(({ accounts }) => findOpen(rights, accounts));
  return (
    <div className="flex min-h-[50px] flex-wrap items-center gap-x-3 border-b border-hairline pr-[38px] pl-9 text-[14.5px] leading-5">
      <span className="min-w-[160px] flex-1 text-ink-muted">All of these</span>
      <span className="ml-auto shrink-0">
        <SoftChoices
          label="All of these"
          value={findSharedReach(rights, open)}
          options={offerReach(rights, open).filter(({ id }) => id !== "off")}
          isDisabled={props.isDisabled}
          onChange={(id) => {
            const chosen = AGENT_LEVELS.find((level) => level === id);
            if (chosen !== undefined) props.onChange(changeReach(rights, open, chosen));
          }}
        />
      </span>
    </div>
  );
}

function AddButton(props: {
  readonly isOpen: boolean;
  readonly count: number;
  readonly onToggle: () => void;
}) {
  const Icon = props.isOpen ? ChevronDown : Plus;
  return (
    <button
      type="button"
      aria-expanded={props.isOpen}
      onClick={props.onToggle}
      className="flex h-[52px] w-full cursor-pointer items-center gap-3 text-left text-[14px]"
    >
      <span className="flex w-6 shrink-0 justify-center text-ink-muted">
        <Icon size={16} strokeWidth={1.85} />
      </span>
      <span className="shrink-0 font-semibold text-ink">Give it another account</span>
      <span className="truncate text-ink-muted">
        It cannot see your other {props.count === 1 ? "one" : props.count}
      </span>
    </button>
  );
}

const MANY_GROUPS = 3;

/**
 * The accounts an agent can reach, and behind a button the ones it cannot see. A row keeps its
 * place until the page opens again, also when its account was given or taken away.
 */
export function AgentReach(props: ReachProps & { readonly groups: ReadonlyArray<AccountGroup> }) {
  const { rights, groups } = props;
  const areaRef = useRef<HTMLDivElement>(null);
  useKeptFocus(areaRef, areaRef);
  const [isAdding, setIsAdding] = useState(false);
  const [firstIds] = useState(() => new Set(rights.read));
  const [touchedKeys, setTouchedKeys] = useState<ReadonlySet<string>>(new Set());
  const known = new Set<string>(groups.flatMap(({ accounts }) => accounts.map(({ id }) => id)));
  const isReached = ({ accounts }: AccountGroup) => findOpen(rights, accounts).length > 0;
  const wasReached = ({ accounts }: AccountGroup) => accounts.some(({ id }) => firstIds.has(id));
  const others = groups.filter(
    (group) => !wasReached(group) && group.accounts.some(({ enabled }) => enabled),
  );
  const unseen = others.filter((group) => !isReached(group));
  const reached = groups.filter(isReached);
  const shownOthers = others.filter(
    (group) => isAdding || isReached(group) || touchedKeys.has(group.key),
  );
  return (
    <div ref={areaRef} tabIndex={-1} className="outline-none">
      {reached.length >= MANY_GROUPS && <AllRow {...props} groups={reached} />}
      {groups.filter(wasReached).map((group) => (
        <GroupRow key={group.key} {...props} group={group} />
      ))}
      {rights.read
        .filter((id) => !known.has(id))
        .map((id) => (
          <GoneRow key={id} {...props} accountId={id} />
        ))}
      {unseen.length > 0 && !props.isDisabled && (
        <AddButton
          isOpen={isAdding}
          count={unseen.length}
          onToggle={() => setIsAdding(!isAdding)}
        />
      )}
      {shownOthers.map((group) => (
        <GroupRow
          key={group.key}
          {...props}
          group={group}
          onChange={(change) => {
            setTouchedKeys(new Set([...touchedKeys, group.key]));
            props.onChange(change);
          }}
        />
      ))}
    </div>
  );
}
