import { ChevronDown, ChevronRight } from "lucide-react";
import { type ReactNode, useState } from "react";

import { formatClock } from "@airdust/shared/inboxTime";

import {
  type ActivityStep,
  groupActivity,
  isLook,
  nameLooks,
  summarizeLooks,
} from "../lib/agentActivity.ts";
import type { AgentConnection } from "../lib/workspaceTypes.ts";

type Activity = AgentConnection["activity"][number];
type OpenActivity = (entry: Activity) => (() => void) | undefined;

function ActivityRow(props: {
  readonly at: number;
  readonly text: string;
  readonly subject: string | undefined;
  /** Something the agent did to others or left for the person, rather than a look. */
  readonly isLoud: boolean;
  readonly isOpen?: boolean | undefined;
  readonly mark?: ReactNode;
  readonly onClick: (() => void) | undefined;
}) {
  return (
    <button
      type="button"
      aria-expanded={props.isOpen}
      disabled={props.onClick === undefined}
      onClick={props.onClick}
      className="-mx-2.5 flex min-h-[38px] w-[calc(100%+20px)] items-center rounded-[9px] px-2.5 text-left text-[14px] leading-5 text-ink-muted enabled:cursor-pointer enabled:hover:bg-surface-hover"
    >
      <span className="w-14 shrink-0 text-[13px] tabular-nums">{formatClock(props.at)}</span>
      <span className="flex min-w-0 flex-1 items-baseline gap-3">
        <span
          className={`max-w-[70%] shrink-0 truncate ${props.isLoud ? "font-semibold text-ink" : ""}`}
        >
          {props.text}
        </span>
        <span className="truncate">{props.subject}</span>
      </span>
      {props.mark}
    </button>
  );
}

function EntryRow({ entry, onOpen }: { readonly entry: Activity; readonly onOpen: OpenActivity }) {
  return (
    <ActivityRow
      at={entry.at}
      text={entry.description}
      subject={entry.title}
      isLoud={!isLook(entry)}
      onClick={onOpen(entry)}
    />
  );
}

/** Several looks as one line, which opens into each of them. */
function LooksRow({
  step,
  onOpen,
}: {
  readonly step: ActivityStep;
  readonly onOpen: OpenActivity;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const Chevron = isOpen ? ChevronDown : ChevronRight;
  return (
    <>
      <ActivityRow
        at={step.at}
        text={summarizeLooks(step.entries)}
        subject={isOpen ? undefined : nameLooks(step.entries)}
        isLoud={false}
        isOpen={isOpen}
        mark={<Chevron size={16} strokeWidth={1.85} className="ml-3 shrink-0" />}
        onClick={() => setIsOpen(!isOpen)}
      />
      {isOpen && (
        <div className="pl-14">
          {step.entries.map((entry) => (
            <EntryRow key={entry.id} entry={entry} onOpen={onOpen} />
          ))}
        </div>
      )}
    </>
  );
}

/** What an agent did, day by day. */
export function AgentActivity(props: {
  readonly activity: ReadonlyArray<Activity>;
  readonly onOpen: OpenActivity;
}) {
  return groupActivity(props.activity).map(({ key, day, steps }) => (
    <section key={key} className="mt-7">
      <h3 className="mb-1 text-[13px] leading-[18px] font-medium text-ink-muted">{day}</h3>
      {steps.map((step) => {
        const [first, ...others] = step.entries;
        if (first === undefined) return null;
        if (others.length > 0) return <LooksRow key={step.id} step={step} onOpen={props.onOpen} />;
        return <EntryRow key={step.id} entry={first} onOpen={props.onOpen} />;
      })}
    </section>
  ));
}
