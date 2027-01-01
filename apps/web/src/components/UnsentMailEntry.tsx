import { isOutboxProblem } from "../lib/outboxLabels.ts";
import { useLocalDrafts } from "../lib/savedDraftEntries.ts";
import type { useAirdustWorkspace } from "../lib/useAirdustWorkspace.ts";
import { IconTooltip } from "./ui/icon-tooltip.tsx";
import { Icon } from "./ui/icon.tsx";

/** Sidebar row for the Outbox page, shown whenever items or drafts wait, or the page is open. */
export function UnsentMailEntry(props: {
  readonly ws: ReturnType<typeof useAirdustWorkspace>;
  readonly collapsed?: boolean | undefined;
}) {
  const items = props.ws.snapshot?.outboxItems ?? [];
  const drafts = useLocalDrafts(props.ws);
  const totalCount = items.length + drafts.length;
  const isActive = props.ws.section === "outbox";
  if (totalCount === 0 && !isActive) return null;
  const isOffline = props.ws.snapshot?.network?.state === "offline";
  const hasProblem = !isOffline && items.some(isOutboxProblem);
  const open = () => props.ws.setSection("outbox");
  if (props.collapsed === true) {
    return (
      <IconTooltip
        label={totalCount > 0 ? `Outbox (${String(totalCount)})` : "Outbox"}
        side="right"
      >
        <button
          type="button"
          data-fold="outbox"
          onClick={open}
          aria-label="Outbox"
          className={`airdust-sidebar-item inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[7px] ${
            isActive
              ? "airdust-sidebar-active text-[var(--sidebar-ink-active)]"
              : "text-[var(--sidebar-ink)]"
          }`}
        >
          <Icon name="upload" filled={isActive} />
        </button>
      </IconTooltip>
    );
  }
  return (
    <button
      type="button"
      data-fold="outbox"
      onClick={open}
      className={`airdust-sidebar-item mt-0.5 flex h-[31px] w-full cursor-pointer items-center justify-between rounded-[7px] px-2.5 text-[13.5px] tracking-[-0.01em] ${
        isActive
          ? "airdust-sidebar-active font-semibold text-[var(--sidebar-ink-active)]"
          : "font-medium text-[var(--sidebar-ink)]"
      }`}
    >
      <span className="inline-flex items-center gap-2.5">
        <Icon name="upload" filled={isActive} />
        <span className="airdust-fold-in">Outbox</span>
      </span>
      {totalCount > 0 && (
        <span
          className={`airdust-fold-in text-[12px] tabular-nums ${
            hasProblem
              ? "font-semibold text-[var(--sidebar-ink-active)]"
              : "text-[var(--sidebar-muted)]"
          }`}
        >
          {totalCount}
        </span>
      )}
    </button>
  );
}
