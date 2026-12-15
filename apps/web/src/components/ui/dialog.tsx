import { useEffect, useRef, useState } from "react";

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';

const PLACEMENTS = {
  top: "inset-x-0 top-panel-top mx-auto",
  center: "inset-0 m-auto h-fit",
} as const;

/** Floating panel over a scrim: keeps focus inside while open and returns it on close. */
export function Dialog({
  label,
  onClose,
  placement = "center",
  instant = false,
  className = "",
  children,
}: {
  readonly label: string;
  readonly onClose: () => void;
  readonly placement?: keyof typeof PLACEMENTS;
  readonly instant?: boolean;
  readonly className?: string;
  readonly children: React.ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [returnFocusTo] = useState<Element | null>(() =>
    typeof document === "undefined" ? null : document.activeElement,
  );

  useEffect(() => {
    const panel = panelRef.current;
    if (panel !== null && !panel.contains(document.activeElement)) {
      const first = panel.querySelector<HTMLElement>("[data-autofocus]") ?? panel;
      first.focus();
    }
    return () => {
      if (
        panel !== null &&
        !panel.isConnected &&
        returnFocusTo instanceof HTMLElement &&
        returnFocusTo.isConnected
      ) {
        returnFocusTo.focus();
      }
    };
  }, [returnFocusTo]);

  const keepFocusInside = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab" || panelRef.current === null) return;
    const focusable = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (first === undefined || last === undefined) {
      event.preventDefault();
      return;
    }
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div
      onClick={onClose}
      className={`fixed inset-0 z-50 bg-scrim ${instant ? "" : "animate-scrim-in"}`}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={keepFocusInside}
        className={`fixed z-50 flex flex-col overflow-clip rounded-panel border border-panel-border bg-panel text-fg shadow-panel outline-none app-no-drag ${PLACEMENTS[placement]} ${instant ? "" : "animate-panel-in"} ${className}`}
      >
        {children}
      </div>
    </div>
  );
}
