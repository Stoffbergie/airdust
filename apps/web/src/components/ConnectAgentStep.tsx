import { type ComponentProps, useState } from "react";

import { AgentMessageDialog } from "./AgentMessageDialog.tsx";
import { ConnectAgentDialog } from "./ConnectAgentDialog.tsx";

/** Connects an assistant: it asks for access by itself, or the person sets it up by hand. */
export function ConnectAgentStep(
  props: Omit<ComponentProps<typeof AgentMessageDialog>, "onSetUpByHand"> &
    Pick<ComponentProps<typeof ConnectAgentDialog>, "accounts" | "onConnect">,
) {
  const [isByHand, setIsByHand] = useState(false);
  if (isByHand) {
    return (
      <ConnectAgentDialog
        accounts={props.accounts}
        onBack={() => setIsByHand(false)}
        onClose={props.onClose}
        onConnect={props.onConnect}
      />
    );
  }
  return (
    <AgentMessageDialog
      onBack={props.onBack}
      onSetUpByHand={() => setIsByHand(true)}
      onClose={props.onClose}
    />
  );
}
