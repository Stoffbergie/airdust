import { useState } from "react";

import { ActionButton } from "../../../ui/controls/action-button.tsx";
import type { useAirdustWorkspace } from "../../../workspace/useAirdustWorkspace.ts";

/** Says below the list why no mail comes in, with the way to change that. Nothing otherwise. */
export function MailClosedNote({ ws }: { readonly ws: ReturnType<typeof useAirdustWorkspace> }) {
  const [isStarting, setIsStarting] = useState(false);
  if (ws.snapshot?.appleMail !== "closed") return null;
  const start = () => {
    setIsStarting(true);
    void ws.showAppleMail(false).finally(() => setIsStarting(false));
  };
  return (
    <div className="flex items-center justify-between gap-2 py-2 pr-3 pl-[18px] text-[12.5px] text-ink-muted">
      <span role="status">Apple Mail is closed</span>
      <ActionButton tone="soft" size="sm" disabled={isStarting} onClick={start}>
        Start Mail
      </ActionButton>
    </div>
  );
}
