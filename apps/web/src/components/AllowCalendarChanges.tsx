import { useState } from "react";

import { ActionButton } from "./ui/action-button.tsx";

/** Asks once before Airdust changes Apple Calendar for the first time. */
export function AllowCalendarChanges(props: {
  readonly onAllow: () => Promise<unknown>;
  readonly onCancel: () => void;
}) {
  const [busy, setBusy] = useState(false);

  const allow = async () => {
    setBusy(true);
    try {
      await props.onAllow();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <span>
        Airdust may not change Apple Calendar yet. Allowing it turns on “Update Mail, Calendar &
        chat apps”, which also updates Apple Mail and marks chats read in Teams and Slack.
      </span>
      <div className="inline-flex gap-1.5">
        <ActionButton tone="primary" size="sm" disabled={busy} onClick={() => void allow()}>
          Allow changes
        </ActionButton>
        <ActionButton tone="secondary" size="sm" onClick={props.onCancel}>
          Not now
        </ActionButton>
      </div>
    </>
  );
}
