import {
  Toast,
  ToastAction,
  ToastClose,
  type ToastData,
  ToastDescription,
  ToastRegion,
  ToastTitle,
  toast,
} from "@ui-sdk/react/toast";
import { X } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";

/**
 * Lets a line leave while another window is in front, like a Touch ID prompt. Its own timer stops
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
      if (durationMs === Infinity) return;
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

function NoticeLine({ entry }: { readonly entry: ToastData<ReactNode> }) {
  const toastRef = useLeavesBehindOtherWindow(entry.id, entry.duration);
  const staysUntilClosed = entry.duration === Infinity;
  return (
    <Toast
      ref={toastRef}
      className="airdust-notice-enter flex min-h-[43px] w-full items-center gap-2 border-t border-hairline bg-pane py-1.5 pr-3 pl-6 text-[13.5px] leading-[18px] font-medium text-ink"
    >
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <ToastTitle className={entry.type === "error" ? "text-danger" : ""} />
        <ToastDescription className="text-[12.5px] text-ink-muted" />
      </div>
      {entry.action !== undefined && (
        <ToastAction className="airdust-press pointer-events-auto h-7 shrink-0 cursor-pointer rounded-full bg-soft-strong px-3 text-[13px] font-semibold" />
      )}
      {staysUntilClosed && (
        <ToastClose
          aria-label="Close"
          className="airdust-press pointer-events-auto inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-[var(--toolbar-icon)] hover:bg-soft hover:text-ink"
        >
          <X size={15} strokeWidth={1.9} aria-hidden="true" />
        </ToastClose>
      )}
    </Toast>
  );
}

/** Enough that failures which stay until they are closed never hide an Undo. */
const MOST_LINES = 8;

/** Keeps the bottom of the window free for the lines, however high they are. */
function makeRoom(region: HTMLElement | null): (() => void) | undefined {
  if (region === null) return undefined;
  const { style } = document.documentElement;
  const observer = new ResizeObserver(() => {
    style.setProperty("--notices-height", `${String(region.offsetHeight)}px`);
  });
  observer.observe(region);
  return () => {
    observer.disconnect();
    style.removeProperty("--notices-height");
  };
}

/**
 * What just happened, as a line along the bottom of the window that moves the rest up. Only its
 * buttons take clicks.
 */
export function ToastHost() {
  return (
    <ToastRegion
      ref={makeRoom}
      side="bottom"
      align="start"
      maxVisible={MOST_LINES}
      aria-label="Notifications"
      className="airdust-toasts pointer-events-none fixed flex translate-none flex-col"
    >
      {(entry) => <NoticeLine key={entry.id} entry={entry} />}
    </ToastRegion>
  );
}
