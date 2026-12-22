import { MailWarning } from "lucide-react";

import { useUnsentMail } from "../lib/unsentMail.ts";
import type { useAirdustWorkspace } from "../lib/useAirdustWorkspace.ts";
import { IconTooltip } from "./ui/icon-tooltip.tsx";

/** Sidebar row that appears only while some mail has not gone out. */
export function UnsentMailEntry(props: {
  readonly ws: ReturnType<typeof useAirdustWorkspace>;
  readonly collapsed?: boolean | undefined;
}) {
  const unsent = useUnsentMail(props.ws);
  if (unsent.length === 0) return null;
  const countTone = unsent.some((mail) => mail.isProblem)
    ? "font-semibold text-danger"
    : "text-[var(--sidebar-muted)]";
  const open = () => props.ws.setActiveModal("unsent");
  if (props.collapsed === true) {
    return (
      <IconTooltip label={`Unsent (${String(unsent.length)})`}>
        <button
          type="button"
          onClick={open}
          aria-label="Unsent"
          className="airdust-sidebar-item inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[7px] text-[var(--sidebar-ink)]"
        >
          <MailWarning size={15.5} strokeWidth={2} />
        </button>
      </IconTooltip>
    );
  }
  return (
    <button
      type="button"
      onClick={open}
      className="airdust-sidebar-item mt-0.5 flex h-[31px] w-full cursor-pointer items-center justify-between rounded-[7px] px-2.5 text-[13.5px] font-medium tracking-[-0.01em] text-[var(--sidebar-ink)]"
    >
      <span className="inline-flex items-center gap-2.5">
        <MailWarning size={15.5} strokeWidth={2} />
        <span>Unsent</span>
      </span>
      <span className={`text-[12px] tabular-nums ${countTone}`}>{unsent.length}</span>
    </button>
  );
}
