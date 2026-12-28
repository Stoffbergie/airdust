// @effect-diagnostics globalDate:off
import { useEffect, useState } from "react";

import type { IncomingCallView } from "@airdust/contracts";
import { buildSenderVisual } from "@airdust/shared/senderVisual";

import { openDesktopCall } from "../lib/desktopHost.ts";
import { AvatarBadge } from "./ui/avatar-badge.tsx";

const BUTTON =
  "airdust-press inline-flex h-8 cursor-pointer items-center rounded-full px-3.5 text-[13px] font-semibold";

function RingingCall(props: { readonly call: IncomingCallView; readonly onGone: () => void }) {
  const { call, onGone } = props;
  const { callerName, ringsUntil } = call;
  const { initials, tint } = buildSenderVisual(callerName);
  useEffect(() => {
    const timer = window.setTimeout(onGone, ringsUntil - Date.now());
    return () => window.clearTimeout(timer);
  }, [ringsUntil, onGone]);
  return (
    <dialog
      open
      role="alertdialog"
      aria-label={`${callerName} is calling`}
      className="airdust-pop fixed top-4 right-4 left-auto z-50 m-0 flex w-[340px] items-center gap-3 border-0 p-3"
    >
      <AvatarBadge initials={initials} tint={tint} avatarUrl={call.avatarUrl} size="lg" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[14px] font-semibold text-ink">{callerName}</p>
        <p className="text-[12.5px] text-ink-muted">Slack huddle</p>
      </div>
      <button
        type="button"
        onClick={onGone}
        className={`${BUTTON} bg-ink/[0.06] text-ink hover:bg-ink/[0.11]`}
      >
        Dismiss
      </button>
      <button
        type="button"
        onClick={() => {
          void openDesktopCall(call.url, call.signIn);
          onGone();
        }}
        className={`${BUTTON} bg-accent text-accent-fg hover:bg-accent-deep`}
      >
        Answer
      </button>
    </dialog>
  );
}

/** Shows who is calling until the call is answered, dismissed or no longer rings. */
export function IncomingCall({ calls }: { readonly calls: ReadonlyArray<IncomingCallView> }) {
  const [goneIds, setGoneIds] = useState<ReadonlySet<string>>(new Set());
  const call = calls.find(({ id }) => !goneIds.has(id));
  if (call === undefined) return null;
  return (
    <RingingCall
      key={call.id}
      call={call}
      onGone={() => setGoneIds((before) => new Set([...before, call.id]))}
    />
  );
}
