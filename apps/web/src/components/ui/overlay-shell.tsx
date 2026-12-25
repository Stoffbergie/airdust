import { Dialog, DialogBackdrop, DialogContent, DialogTitle } from "@ui-sdk/react/dialog";
import type { ReactNode } from "react";

import { useDimmedApp } from "../../lib/overlayScrim.ts";

interface OverlayShellProps {
  readonly children: ReactNode;
  readonly onClose: () => void;
  readonly title?: string;
  readonly align?: "center" | "top";
  readonly isInstant?: boolean;
  readonly widthClass?: string;
  readonly initialFocus?: () => HTMLElement | null;
}

export function OverlayShell({
  children,
  onClose,
  title = "Dialog",
  align = "center",
  isInstant = false,
  widthClass = "w-[560px]",
  initialFocus,
}: OverlayShellProps) {
  const { appearsAtOnce, isInFront } = useDimmedApp(isInstant);
  const isTop = align === "top";
  const enterClass = isTop ? "airdust-dialog-top-enter" : "airdust-dialog-center-enter";
  const positionClass = isTop ? "inset-x-0 top-[96px] bottom-auto mx-auto" : "inset-0 m-auto";

  const handleClose = () => {
    onClose();
    window.requestAnimationFrame(() => {
      if (document.activeElement instanceof HTMLButtonElement) {
        document.activeElement.blur();
      }
    });
  };

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) {
          handleClose();
        }
      }}
    >
      {isInFront && (
        <DialogBackdrop className="fixed inset-0 z-50 bg-[var(--backdrop-scrim)] backdrop-blur-[2px]" />
      )}
      <DialogContent
        {...(initialFocus !== undefined && { initialFocus })}
        className={`fixed z-50 flex h-fit max-h-[calc(100vh-48px)] max-w-[calc(100vw-32px)] flex-col overflow-hidden rounded-[16px] border border-hairline bg-[var(--sheet-canvas)] p-0 text-ink shadow-[var(--shadow-modal)] outline-none ${appearsAtOnce ? "" : enterClass} ${positionClass} ${widthClass}`}
      >
        <DialogTitle className="sr-only">{title}</DialogTitle>
        {children}
      </DialogContent>
    </Dialog>
  );
}
