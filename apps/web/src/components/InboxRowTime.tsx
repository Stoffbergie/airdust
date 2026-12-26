import { Flag, Pencil } from "lucide-react";

import type { InboxItem } from "../lib/workspaceTypes.ts";

/** When a row of the inbox came in, after the mark of a flag or a draft. */
export function InboxRowTime({ item }: { readonly item: InboxItem }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-[11.5px] text-ink-muted tabular-nums">
      {item.flagged && (
        <Flag size={10} strokeWidth={2.2} aria-hidden="true" className="fill-flag text-flag" />
      )}
      {item.kind === "agent" && (
        <Pencil size={10} strokeWidth={2} aria-hidden="true" className="text-ink-muted" />
      )}
      <span>{item.time}</span>
    </span>
  );
}
