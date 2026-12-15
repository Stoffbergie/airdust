import { RotateCcwIcon, SendHorizontalIcon, Trash2Icon } from "lucide-react";
import { useEffect, useState } from "react";

import { OUTBOX_TAB_ID, type OutboxItem } from "../lib/outbox.ts";
import { Button } from "./ui/button.tsx";

interface OutboxTrayProps {
  readonly items: ReadonlyArray<OutboxItem>;
  readonly compact?: boolean | undefined;
  readonly onUndo: (item: OutboxItem) => void;
  readonly onSendNow: (id: string) => void;
  readonly onRetry: (id: string) => void;
  readonly onDiscard: (id: string) => void;
}

/** Renders locally queued messages as flat hairline-separated rows above the composer. */
export function OutboxTray({
  items,
  compact = false,
  onUndo,
  onSendNow,
  onRetry,
  onDiscard,
}: OutboxTrayProps) {
  const hasPending = items.some((item) => item.status === "pending");
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!hasPending) return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 250);
    return () => window.clearInterval(timer);
  }, [hasPending]);

  if (items.length === 0) return null;

  return (
    <div
      data-outbox-tray=""
      className={
        compact
          ? "divide-y divide-hairline border-t border-hairline px-4"
          : "divide-y divide-hairline border-t border-hairline px-reader"
      }
    >
      {items.map((item) => {
        const remainingSec = Math.max(1, Math.ceil((item.sendAfterMs - nowMs) / 1000));
        const ownedElsewhere = item.ownerTabId !== null && item.ownerTabId !== OUTBOX_TAB_ID;
        let pendingLabel = `Sending in ${remainingSec}s…`;
        if (ownedElsewhere && item.sendAfterMs <= nowMs) {
          pendingLabel = "Queued in another tab";
        } else if (!item.persisted) {
          pendingLabel = `Sending in ${remainingSec}s… (this tab only)`;
        }
        return (
          <div
            key={item.id}
            data-outbox-item={item.status}
            className="flex items-center gap-3 py-2 text-label"
          >
            <div className="min-w-0 flex-1">
              <div className="truncate text-fg-body">
                {item.subject ? `${item.subject} · ${item.plainText}` : item.plainText}
              </div>
              {item.status === "pending" ? (
                <div className="tabular text-meta text-secondary">{pendingLabel}</div>
              ) : null}
              {item.status === "sending" ? (
                <div className="text-meta text-secondary">Sending…</div>
              ) : null}
              {item.status === "failed" ? (
                <div role="alert" className="text-meta text-danger">
                  {item.error ?? "Couldn’t send. Retry or discard."}
                </div>
              ) : null}
            </div>

            {item.status === "pending" ? (
              <div className="flex shrink-0 items-center gap-1.5">
                <Button tone="plain" size="small" onClick={() => onUndo(item)} className="gap-1">
                  <RotateCcwIcon size={12} strokeWidth={2.2} />
                  Undo
                </Button>
                <Button
                  tone="soft"
                  size="small"
                  onClick={() => onSendNow(item.id)}
                  className="gap-1"
                >
                  <SendHorizontalIcon size={12} strokeWidth={2.2} />
                  Send now
                </Button>
              </div>
            ) : null}

            {item.status === "failed" ? (
              <div className="flex shrink-0 items-center gap-1.5">
                <Button tone="soft" size="small" onClick={() => onRetry(item.id)}>
                  Retry
                </Button>
                <Button
                  tone="plain"
                  size="small"
                  onClick={() => onDiscard(item.id)}
                  className="gap-1 text-danger hover:text-danger"
                >
                  <Trash2Icon size={12} strokeWidth={2.2} />
                  Discard
                </Button>
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
