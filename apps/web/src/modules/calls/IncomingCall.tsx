// @effect-diagnostics globalDate:off
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

import type { IncomingCallView } from "@airdust/contracts";
import { buildSenderVisual } from "@airdust/shared/people/senderVisual";

import { useFrontDialog } from "../../ui/behaviour/overlayScrim.ts";
import { AvatarBadge } from "../../ui/icons/avatar-badge.tsx";
import { answerCall, silenceCall } from "./incomingCall.ts";

const BUTTON =
  "airdust-press inline-flex h-8 cursor-pointer items-center rounded-full px-3.5 text-[13px] font-semibold";

function comeToFront(card: HTMLElement | null): void {
  card?.showPopover();
}

function RingingCall(props: { readonly call: IncomingCallView; readonly onGone: () => void }) {
  const { call, onGone } = props;
  const { callerName, ringsUntil } = call;
  const { initials, tint } = buildSenderVisual(callerName);
  useEffect(() => {
    const timer = window.setTimeout(onGone, ringsUntil - Date.now());
    return () => window.clearTimeout(timer);
  }, [ringsUntil, onGone]);
  return (
    <section
      ref={comeToFront}
      popover="manual"
      role="alert"
      data-incoming-call
      aria-label={`${callerName} is calling`}
      className="airdust-pop pointer-events-auto fixed inset-auto top-4 right-4 m-0 flex w-[340px] items-center gap-3 border-0 p-3"
    >
      <AvatarBadge initials={initials} tint={tint} avatarUrl={call.avatarUrl} size="lg" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[14px] font-semibold text-ink">{callerName}</p>
        <p className="text-[12.5px] text-ink-muted">Slack huddle</p>
      </div>
      <button
        type="button"
        onClick={() => {
          silenceCall(call);
          onGone();
        }}
        className={`${BUTTON} bg-ink/[0.06] text-ink hover:bg-ink/[0.11]`}
      >
        Dismiss
      </button>
      <button
        type="button"
        onClick={() => {
          answerCall(call);
          onGone();
        }}
        className={`${BUTTON} bg-accent text-accent-fg hover:bg-accent-deep`}
      >
        Answer
      </button>
    </section>
  );
}

/** Tells one ringing from another, as the same call can ring again after an invitation. */
function nameRing({ id, ringsUntil }: IncomingCallView): string {
  return `${id} ${String(ringsUntil)}`;
}

/**
 * Shows who is calling until the call is answered, dismissed or no longer rings. It comes along
 * into a dialog, so it can be answered from there too.
 */
export function IncomingCall({ calls }: { readonly calls: ReadonlyArray<IncomingCallView> }) {
  const [goneRings, setGoneRings] = useState<ReadonlySet<string>>(new Set());
  const front = useFrontDialog();
  const stillKnownRings = calls.map(nameRing).filter((ring) => goneRings.has(ring));
  if (stillKnownRings.length < goneRings.size) setGoneRings(new Set(stillKnownRings));
  const call = calls.find((known) => !goneRings.has(nameRing(known)));
  if (call === undefined) return null;
  const ring = nameRing(call);
  return createPortal(
    <RingingCall
      key={ring}
      call={call}
      onGone={() => setGoneRings((before) => new Set([...before, ring]))}
    />,
    front,
  );
}
