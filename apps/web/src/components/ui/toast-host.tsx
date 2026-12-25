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
      className="airdust-popover-enter pointer-events-none flex items-center gap-3 rounded-[10px] border border-hairline-strong bg-ink px-3.5 py-2 text-[12.5px] font-medium text-[var(--sheet-canvas)] shadow-[var(--shadow-popover)]"
    >
      <div className="flex flex-col [overflow-wrap:anywhere]">
        <ToastTitle className="leading-4 font-medium" />
        <ToastDescription className="text-[11.5px] opacity-80" />
      </div>
      {entry.action !== undefined && (
        <ToastAction className="pointer-events-auto cursor-pointer rounded-[6px] bg-white/14 px-2 py-0.5 text-[12px] font-semibold hover:bg-white/22" />
      )}
    </Toast>
  );
}

/**
 * Toasts below the headers and in front of everything. Only the button of a toast takes clicks, the
 * rest go to what is under it.
 */
export function ToastHost() {
  return (
    <ToastRegion
      side="top"
      align="center"
      maxVisible={3}
      aria-label="Notifications"
      className="pointer-events-none fixed inset-x-0 top-[62px] mx-auto flex w-fit max-w-[calc(100vw-24px)] translate-none flex-col items-center gap-2"
    >
      {(entry) => <HostedToast key={entry.id} entry={entry} />}
    </ToastRegion>
  );
}
