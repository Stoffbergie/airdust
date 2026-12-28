import { Users } from "lucide-react";
import { type RefObject, useRef } from "react";

import type { AgentChange, AgentLevel, AgentRights } from "@airdust/contracts";
import { AGENT_LEVELS, canAnswerFrom, levelOf } from "@airdust/shared/agentRights";

import type { AccountGroup } from "../lib/accountGroups.ts";
import { filterGroups, LEVEL_CHOICES } from "../lib/agentLevels.ts";
import { type AgentRowPlace, ROW_CLASSES } from "../lib/agentRows.ts";
import { useKeptFocus } from "../lib/useKeptFocus.ts";
import { AgentAccounts } from "./AgentAccounts.tsx";
import { SoftChoices } from "./ui/soft-choices.tsx";

const RECIPIENT_CHOICES = [
  { id: "known-only", name: "People you know" },
  { id: "any", name: "Anyone who wrote to you" },
];

function RecipientsRow(props: {
  readonly place: AgentRowPlace;
  readonly sendPolicy: AgentRights["sendPolicy"];
  readonly isDisabled: boolean;
  readonly onChange: (change: AgentChange) => void;
}) {
  const { row, icon } = ROW_CLASSES[props.place];
  return (
    <div className={`flex flex-wrap items-center border-t border-hairline ${row}`}>
      <span className={`flex shrink-0 justify-center text-ink-muted ${icon}`}>
        <Users size={18} strokeWidth={1.85} />
      </span>
      <span className="mr-auto text-[14.5px] leading-5 font-semibold text-ink">Answers go to</span>
      <SoftChoices
        label="Answers go to"
        value={props.sendPolicy}
        options={RECIPIENT_CHOICES}
        isDisabled={props.isDisabled}
        onChange={(id) => props.onChange({ sendPolicy: id === "any" ? "any" : "known-only" })}
      />
    </div>
  );
}

/** Which accounts a level is offered for: a right needs the ones before it. */
function offerAccounts(
  groups: ReadonlyArray<AccountGroup>,
  rights: AgentRights,
  level: AgentLevel,
): ReadonlyArray<AccountGroup> {
  if (level === "read") return groups;
  const before = level === "draft" ? rights.read : rights.draft;
  return filterGroups(groups, ({ id, source }) => before.includes(id) && canAnswerFrom(source));
}

/** For each level up to the one an agent has, the accounts it holds for, and who gets its answers. */
export function AgentAdvanced(props: {
  /** What opened this, which gets the keyboard when a row that had it is gone. */
  readonly toggleRef: RefObject<HTMLElement | null>;
  readonly place: AgentRowPlace;
  readonly rights: AgentRights;
  readonly groups: ReadonlyArray<AccountGroup>;
  readonly isDisabled?: boolean | undefined;
  readonly onChange: (change: AgentChange) => void;
}) {
  const { place, rights, onChange } = props;
  const areaRef = useRef<HTMLDivElement>(null);
  useKeptFocus(areaRef, props.toggleRef);
  const isDisabled = props.isDisabled === true;
  const level = levelOf(rights);
  const shown = LEVEL_CHOICES.slice(0, AGENT_LEVELS.indexOf(level) + 1);
  return (
    <div ref={areaRef}>
      {shown.map(({ id: right, name }) => (
        <section key={right} aria-label={name} className="mt-[22px] shrink-0 first-of-type:mt-3">
          <h4 className="mb-0.5 text-[13px] leading-[18px] font-medium text-ink-muted">{name}</h4>
          <AgentAccounts
            place={place}
            right={right}
            groups={offerAccounts(props.groups, rights, right)}
            allowedIds={rights[right]}
            isDisabled={isDisabled}
            onChange={(accountIds, enabled) => onChange({ right, accountIds, enabled })}
          />
          {right === "write" && (
            <RecipientsRow
              place={place}
              sendPolicy={rights.sendPolicy}
              isDisabled={isDisabled}
              onChange={onChange}
            />
          )}
        </section>
      ))}
    </div>
  );
}
