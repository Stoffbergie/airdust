import { useState } from "react";

import { focusOnShow } from "../lib/focusOnShow.ts";
import { formatPastTime } from "../lib/pastTime.ts";
import type { AgentConnection } from "../lib/workspaceTypes.ts";
import { AgentIconPicker } from "./AgentIconPicker.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { AgentMark } from "./ui/agent-mark.tsx";
import { HeaderWords } from "./ui/header-words.tsx";

interface AgentHeaderProps {
  readonly agent: AgentConnection;
  readonly onSetIcon: (icon: AgentConnection["icon"]) => void;
  readonly onRevoke: () => Promise<boolean>;
  readonly onRestore: () => Promise<boolean>;
  readonly onRemove: () => Promise<boolean>;
}

/** Asks once more in the same place. Escape and Cancel go back to the button it came from. */
function ConfirmButtons(props: {
  readonly question: string;
  readonly name: string;
  readonly isBusy: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}) {
  return (
    <div
      role="group"
      aria-label={props.question}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        props.onCancel();
      }}
      className="flex shrink-0 items-center gap-1.5"
    >
      <span className="mr-1.5 text-[13.5px] text-ink-muted">{props.question}</span>
      <ActionButton
        ref={focusOnShow}
        tone="ghost"
        className="text-ink!"
        disabled={props.isBusy}
        onClick={props.onCancel}
      >
        Cancel
      </ActionButton>
      <ActionButton
        tone="danger"
        disabled={props.isBusy}
        onClick={(event) => {
          if (event.detail > 1) return;
          props.onConfirm();
        }}
      >
        {props.name}
      </ActionButton>
    </div>
  );
}

type ConfirmStep = "start" | "asking" | "busy" | "cancelled" | "finished";

function AccessButtons({ agent, onRevoke, onRestore, onRemove }: AgentHeaderProps) {
  const [state, setState] = useState<{ readonly step: ConfirmStep; readonly revoked: boolean }>({
    step: "start",
    revoked: agent.revoked,
  });
  const step = state.step === "asking" && state.revoked !== agent.revoked ? "start" : state.step;
  const setStep = (next: ConfirmStep) => setState({ step: next, revoked: agent.revoked });
  const change = agent.revoked
    ? { button: "Remove", question: "Remove this connection?", name: "Remove", run: onRemove }
    : { button: "Revoke access", question: "Take away all access?", name: "Revoke", run: onRevoke };
  if (step === "asking" || step === "busy") {
    return (
      <ConfirmButtons
        question={change.question}
        name={change.name}
        isBusy={step === "busy"}
        onCancel={() => setStep("cancelled")}
        onConfirm={() => {
          setStep("busy");
          void change.run().finally(() => setStep("finished"));
        }}
      />
    );
  }
  const showRestore = agent.revoked && !agent.isAltered;
  const focusRestore = step === "finished" && showRestore;
  const focusDanger = step === "cancelled" || (step === "finished" && !showRestore);
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      {showRestore && (
        <ActionButton
          ref={focusRestore ? focusOnShow : undefined}
          tone="ghost"
          className="text-ink!"
          onClick={() => void onRestore()}
        >
          Restore
        </ActionButton>
      )}
      <ActionButton
        ref={focusDanger ? focusOnShow : undefined}
        tone="ghost"
        className="text-danger!"
        onClick={() => setStep("asking")}
      >
        {change.button}
      </ActionButton>
    </div>
  );
}

function describeLastUse({ revoked, lastActive }: AgentConnection): string {
  if (revoked) return "Access revoked";
  if (lastActive === undefined) return "Not used yet";
  return `Last used ${formatPastTime(lastActive).replace("Yesterday", "yesterday")}`;
}

/** Which agent this is and, at the right, the way to take away its access. */
export function AgentHeader(props: AgentHeaderProps) {
  const { agent } = props;
  return (
    <header className="airdust-drag-region flex h-[54px] shrink-0 items-center gap-2 border-b border-hairline pr-[18px] pl-6">
      <AgentIconPicker
        name={agent.name}
        icon={agent.icon}
        onChange={props.onSetIcon}
        trigger={
          <button
            type="button"
            title="Change icon"
            aria-label={`Change the icon of ${agent.name}`}
            className="-ml-1.5 flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-[9px] hover:bg-soft"
          >
            <AgentMark agent={agent} size={24} />
          </button>
        }
      />
      <h2 className="min-w-0 truncate text-[16px] font-[650] tracking-[-0.01em] text-ink">
        {agent.name}
      </h2>
      <span className="ml-0.5 min-w-0 flex-1 truncate text-[13.5px] text-ink-muted">
        {describeLastUse(agent)}
      </span>
      <HeaderWords page={agent.id} />
      <AccessButtons {...props} />
    </header>
  );
}
