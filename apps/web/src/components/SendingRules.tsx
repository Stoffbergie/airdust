import type { AgentChange, AgentRights } from "@airdust/contracts";
import { describeReceivers } from "@airdust/shared/agentRights";

import { SoftChoices } from "./ui/soft-choices.tsx";

const RECIPIENT_CHOICES = [
  { id: "known-only", name: "People you know" },
  { id: "any", name: "Anyone" },
];

/** Who gets what an agent sends by itself. */
export function SendingRules(props: {
  readonly rights: AgentRights;
  readonly isDisabled?: boolean | undefined;
  readonly onChange: (change: AgentChange) => void;
}) {
  return (
    <div className="flex min-h-[50px] flex-wrap items-center gap-x-3 text-[14.5px] leading-5">
      <span className="min-w-[160px] flex-1">
        <span className="block font-semibold text-ink">It may answer</span>
        <span className="block text-[13px] leading-[18px] text-ink-muted">
          {props.rights.sendPolicy === "any" ? "Answers go" : "Answers only go"}{" "}
          {describeReceivers(props.rights)}
        </span>
      </span>
      <SoftChoices
        label="It may answer"
        value={props.rights.sendPolicy}
        options={RECIPIENT_CHOICES}
        isDisabled={props.isDisabled}
        onChange={(id) => props.onChange({ sendPolicy: id === "any" ? "any" : "known-only" })}
      />
    </div>
  );
}
