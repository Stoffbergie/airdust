import { Dialog, DialogBackdrop, DialogContent, DialogTitle } from "@ui-sdk/react/dialog";
import type { ReactNode } from "react";

interface OverlayShellProps {
  readonly children: ReactNode;
  readonly onClose: () => void;
  readonly title?: string;
  readonly align?: "center" | "top";
  readonly widthClass?: string;
}

export function OverlayShell({
  children,
  onClose,
  title = "Dialog",
  align = "center",
  widthClass = "w-[560px]",
}: OverlayShellProps) {
  const positionClass =
    align === "top"
      ? "top-[96px] left-1/2 -translate-x-1/2"
      : "top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2";

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
    >
      <DialogBackdrop className="fixed inset-0 z-50 bg-[#0f162e]/30 backdrop-blur-[2px]" />
      <DialogContent
        className={`fixed z-50 m-0 max-w-[calc(100vw-32px)] overflow-hidden rounded-[16px] border border-hairline-strong bg-[var(--sheet-canvas)] p-0 text-ink shadow-[0_28px_70px_-16px_rgba(22,28,68,0.32),0_6px_16px_rgba(22,28,68,0.10)] outline-none ${positionClass} ${widthClass}`}
      >
        <DialogTitle className="sr-only">{title}</DialogTitle>
        {children}
      </DialogContent>
    </Dialog>
  );
}
