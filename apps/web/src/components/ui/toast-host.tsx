import {
  Toast,
  ToastAction,
  type ToastData,
  ToastDescription,
  ToastRegion,
  ToastTitle,
  toast,
} from "@ui-sdk/react/toast";
import { type ReactNode, useEffect, useRef } from "react";

import { useOverlayScrim } from "../../lib/overlayScrim.ts";

/**
 * Lets a toast leave while another window is in front, like a Touch ID prompt. Its own timer stops
 * then, though the toast is still in view.
 */
function useLeavesBehindOtherWindow(id: string, durationMs: number) {
  const toastRef = useRef<HTMLLIElement>(null);
  useEffect(() => {
    let timer = 0;
    const leave = () => {
      const element = toastRef.current;
      const isHeld = element?.matches(":hover") || element?.contains(document.activeElement);
      if (isHeld) startTimer();
      else toast.dismiss(id);
    };
    const startTimer = () => {
      window.clearTimeout(timer);
      const isBehind = document.visibilityState === "visible" && !document.hasFocus();
      if (isBehind) timer = window.setTimeout(leave, durationMs);
    };
    startTimer();
    window.addEventListener("blur", startTimer);
    window.addEventListener("focus", startTimer);
    document.addEventListener("visibilitychange", startTimer);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("blur", startTimer);
      window.removeEventListener("focus", startTimer);
      document.removeEventListener("visibilitychange", startTimer);
    };
  }, [id, durationMs]);
  return toastRef;
}

function HostedToast({ entry }: { readonly entry: ToastData<ReactNode> }) {
  const toastRef = useLeavesBehindOtherWindow(entry.id, entry.duration);
  return (
    <Toast
      ref={toastRef}
      className="airdust-toast-enter pointer-events-none flex min-h-[42px] items-center gap-3.5 rounded-[21px] bg-accent py-1.5 pr-[18px] pl-[18px] text-[14px] font-medium text-accent-fg shadow-[var(--shadow-toast)] has-[button]:pr-2"
    >
      <div className="flex flex-col [overflow-wrap:anywhere]">
        <ToastTitle className="leading-5 font-medium" />
        <ToastDescription className="text-[12.5px] leading-[17px]" />
      </div>
      {entry.action !== undefined && (
        <ToastAction className="pointer-events-auto h-7 shrink-0 cursor-pointer rounded-full bg-[color-mix(in_oklab,var(--toast-tint)_18%,transparent)] px-3 text-[13px] font-semibold hover:bg-[color-mix(in_oklab,var(--toast-tint)_24%,transparent)]" />
      )}
    </Toast>
  );
}

/**
 * What just happened, as a dark pill over the open item, with Undo when there is one. In front of
 * everything. Only the button of a toast takes clicks, the rest go to what is under it.
 */
export function ToastHost() {
  const { openDialogs } = useOverlayScrim();
  return (
    <ToastRegion
      side="bottom"
      align="center"
      maxVisible={3}
      aria-label="Notifications"
      data-over-dialog={openDialogs.length > 0}
      className="airdust-toasts pointer-events-none fixed mx-auto flex w-fit translate-none flex-col items-center gap-2"
    >
      {(entry) => <HostedToast key={entry.id} entry={entry} />}
    </ToastRegion>
  );
}
