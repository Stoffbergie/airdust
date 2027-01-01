import { Dialog, DialogBackdrop, DialogContent, DialogTitle } from "@ui-sdk/react/dialog";
import type { ReactNode } from "react";

import { useDimmedApp } from "../behaviour/overlayScrim.ts";
import { HeaderWords } from "../header-words.tsx";

interface OverlayShellProps {
  readonly children: ReactNode;
  readonly onClose: () => void;
  /** What Escape does instead of closing, like going back a page. */
  readonly onEscape?: (() => void) | undefined;
  readonly title?: string;
  readonly align?: "center" | "top";
  readonly isInstant?: boolean;
  readonly widthClass?: string;
  readonly heightClass?: string;
  readonly initialFocus?: () => HTMLElement | null;
}

/** Every dialog: rounded, a soft shadow, the app behind it dimmed and blurred. Escape closes it. */
export function OverlayShell({
  children,
  onClose,
  onEscape,
  title = "Dialog",
  align = "center",
  isInstant = false,
  widthClass = "w-[560px]",
  heightClass = "h-fit",
  initialFocus,
}: OverlayShellProps) {
  const { appearsAtOnce, isInFront } = useDimmedApp(isInstant);
  const isTop = align === "top";
  const enterClass = isTop ? "airdust-dialog-top-enter" : "airdust-dialog-center-enter";
  const positionClass = isTop
    ? "inset-x-0 top-[min(112px,14vh)] bottom-auto mx-auto max-h-[calc(100vh-min(112px,14vh)-16px)]"
    : "inset-x-0 top-0 bottom-0 m-auto";

  return (
    <Dialog
      open
      onOpenChange={(next, details) => {
        if (next) return;
        if (details.reason === "escape-key" && onEscape !== undefined) {
          details.cancel();
          onEscape();
          return;
        }
        onClose();
      }}
    >
      {isInFront && (
        <DialogBackdrop className="fixed inset-0 z-50 bg-[var(--backdrop-scrim)] backdrop-blur-[2px]" />
      )}
      <DialogContent
        {...(initialFocus !== undefined && { initialFocus })}
        className={`airdust-dialog airdust-raised fixed z-50 flex max-w-[calc(100vw-32px)] flex-col overflow-hidden rounded-[18px] p-0 shadow-[var(--shadow-modal)] outline-none ${appearsAtOnce ? "" : enterClass} ${positionClass} ${widthClass} ${heightClass}`}
      >
        <DialogTitle className="sr-only">{title}</DialogTitle>
        <div className="flex shrink-0 px-5 has-[[data-said]]:pt-3">
          <HeaderWords level="window" page={title} />
        </div>
        {children}
      </DialogContent>
    </Dialog>
  );
}
