import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import { useCopied } from "../../ui/behaviour/useCopied.ts";
import { ActionButton } from "../../ui/controls/action-button.tsx";
import { PaneDialog } from "../../ui/popups/pane-dialog.tsx";
import { type AgentCommand, writeConnectMessage } from "./agentSetup.ts";

/** Reads how an assistant reaches this Airdust, which stays the same while it runs. */
function useAgentCommand() {
  const [command, setCommand] = useState<AgentCommand>();
  const [hasFailed, setHasFailed] = useState(false);
  useEffect(() => {
    let isShown = true;
    callDaemonRpc<AgentCommand>("agents.describeSetup").then(
      (found) => isShown && setCommand(found),
      () => isShown && setHasFailed(true),
    );
    return () => {
      isShown = false;
    };
  }, []);
  return { command, hasFailed };
}

/** Gives a message to paste into any assistant, which then asks for access by itself. */
export function AgentMessageDialog(props: {
  /** Goes to the step before this one, during the first setup. */
  readonly onBack: (() => void) | undefined;
  readonly onSetUpByHand: () => void;
  readonly onClose: () => void;
}) {
  const { command, hasFailed } = useAgentCommand();
  const message = command === undefined ? undefined : writeConnectMessage(command);
  const { copy, resultLabel } = useCopied(
    message === undefined ? "" : [message.before, message.command, message.after].join("\n\n"),
  );
  return (
    <PaneDialog
      label="Connect an agent"
      onSubmit={() => void copy()}
      onClose={props.onBack !== undefined ? () => undefined : props.onClose}
      footer={
        <>
          {props.onBack !== undefined && (
            <ActionButton tone="ghost" size="lg" onClick={props.onBack}>
              Back
            </ActionButton>
          )}
          <ActionButton
            tone="ghost"
            size="lg"
            className={props.onBack === undefined ? "mr-auto -ml-5" : "mr-auto"}
            onClick={props.onSetUpByHand}
          >
            Set up by hand
          </ActionButton>
          <ActionButton tone="ghost" size="lg" onClick={props.onClose}>
            Cancel
          </ActionButton>
          <ActionButton type="submit" size="lg" disabled={message === undefined}>
            <span aria-live="polite">{resultLabel ?? "Copy message"}</span>
          </ActionButton>
        </>
      }
    >
      <p className="text-[14px] leading-[21px] text-ink-muted">
        Paste this message into Claude Code, Codex or any agent that can run commands on this Mac.
        It asks for access, and you approve it here.
      </p>
      <div className="flex min-h-[192px] flex-col gap-3 rounded-[14px] bg-soft px-[18px] py-4 text-[13.5px] leading-5 text-ink-secondary select-text">
        {hasFailed && <p>Airdust could not write the message. Close this and try again.</p>}
        {message !== undefined && (
          <>
            <p>{message.before}</p>
            <code className="font-mono text-[12px] leading-[18px] break-words text-ink">
              {message.command}
            </code>
            <p>{message.after}</p>
          </>
        )}
      </div>
    </PaneDialog>
  );
}
