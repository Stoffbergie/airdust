import { useEffect, useRef } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { ChatNotifyView } from "@airdust/contracts";

import { toastRpcError } from "../lib/workspaceActionHelpers.ts";
import { SoftChoice } from "./ui/soft-choice.tsx";

const REACHES = [
  { reach: "everything", label: "Everything" },
  { reach: "mentions", label: "Mentions" },
  { reach: "nothing", label: "Nothing" },
] as const;

const QUIET_TIMES = [
  { quietFor: "hour", label: "For an hour" },
  { quietFor: "tomorrow", label: "Until tomorrow" },
  { quietFor: "always", label: "Always" },
] as const;

/** Which messages of a conversation come into the inbox, and for how long none do. */
export function ChatNotifyChoice(props: {
  readonly channelId: string;
  readonly notify: ChatNotifyView;
  /** While the pointer or focus is on it, the messages can show what a choice means. */
  readonly onLookedAt: (isLookedAt: boolean) => void;
}) {
  const { channelId, notify, onLookedAt } = props;
  const groupRef = useRef<HTMLDivElement>(null);
  const isHoveredRef = useRef(false);
  const isFocusedRef = useRef(false);
  const syncLookedAt = () => onLookedAt(isHoveredRef.current || isFocusedRef.current);
  useEffect(() => {
    if (
      notify.reach !== "nothing" &&
      isFocusedRef.current &&
      !groupRef.current?.contains(document.activeElement)
    ) {
      isFocusedRef.current = false;
      onLookedAt(isHoveredRef.current);
    }
  }, [notify.reach, onLookedAt]);
  const choose = (next: ChatNotifyView) =>
    void callDaemonRpc("chat.setNotify", { channelId, notify: next }).catch((err: unknown) =>
      toastRpcError(err, "Could not change this"),
    );
  return (
    <div
      ref={groupRef}
      role="group"
      aria-label="What comes into the inbox"
      onPointerEnter={() => {
        isHoveredRef.current = true;
        syncLookedAt();
      }}
      onPointerLeave={() => {
        isHoveredRef.current = false;
        syncLookedAt();
      }}
      onFocus={() => {
        isFocusedRef.current = true;
        syncLookedAt();
      }}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        isFocusedRef.current = false;
        syncLookedAt();
      }}
      className="flex flex-wrap items-center gap-1.5"
    >
      {REACHES.map(({ reach, label }) => (
        <SoftChoice
          key={reach}
          isOn={notify.reach === reach}
          onClick={() =>
            choose(reach === "nothing" ? { reach, quietFor: notify.quietFor ?? "hour" } : { reach })
          }
        >
          {label}
        </SoftChoice>
      ))}
      {notify.reach === "nothing" && (
        <div
          role="group"
          aria-label="For how long"
          className="flex basis-full flex-wrap gap-1.5 pl-1"
        >
          {QUIET_TIMES.map(({ quietFor, label }) => (
            <button
              key={quietFor}
              type="button"
              aria-pressed={notify.quietFor === quietFor}
              onClick={() => choose({ reach: "nothing", quietFor })}
              className="h-8 cursor-pointer rounded-[10px] px-[11px] text-[13px] font-semibold text-ink shadow-[inset_0_0_0_1px_var(--hairline-strong)] hover:bg-soft aria-pressed:bg-soft aria-pressed:shadow-none"
            >
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
