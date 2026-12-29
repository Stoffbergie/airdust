import { ChevronDown, Plus, Unplug } from "lucide-react";
import { useRef, useState } from "react";

import { AGENT_LEVELS } from "@airdust/shared/agentRights";

import type { AccountGroup } from "../lib/accountGroups.ts";
import { changeReach, findOpen, findSharedReach, offerReach } from "../lib/agentReach.ts";
import { useKeptFocus } from "../lib/useKeptFocus.ts";
import { ReachAccount } from "./ReachAccount.tsx";
import { type ReachProps, ReachRow } from "./ReachRow.tsx";
import { SoftChoices } from "./ui/soft-choices.tsx";

function GoneRow(props: ReachProps & { readonly accountId: string }) {
  const { accountId } = props;
  const takeAway = (id: string) => {
    if (id === "off") props.onChange({ right: "read", accountIds: [accountId], enabled: false });
  };
  return (
    <div className="border-b border-hairline">
      <ReachAccount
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
        <ReachRow key={group.key} {...props} group={group} />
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
        <ReachRow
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
