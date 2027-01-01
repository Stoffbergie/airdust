import { useState } from "react";

import { focusOnShow } from "../../ui/behaviour/focusOnShow.ts";
import { ActionButton } from "../../ui/controls/action-button.tsx";
import type { AgentConnection } from "../../workspace/workspaceTypes.ts";

interface AccessButtonsProps {
  readonly agent: AgentConnection;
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

/** Takes away the access of an agent, and gives it back or removes the agent after that. */
export function AccessButtons({ agent, onRevoke, onRestore, onRemove }: AccessButtonsProps) {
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
