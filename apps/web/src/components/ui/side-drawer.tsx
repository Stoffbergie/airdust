import type { ReactNode } from "react";

/** Panel on the right edge. Slides both ways, and turns around from where it is when interrupted. */
export function SideDrawer(props: {
  readonly isOpen: boolean;
  readonly label: string;
  readonly widthPx: number;
  readonly children: ReactNode;
}) {
  return (
    <dialog
      open={props.isOpen}
      inert={!props.isOpen}
      aria-label={props.label}
      style={{ width: `${String(props.widthPx)}px` }}
      className="airdust-side-drawer fixed inset-y-0 right-0 left-auto z-40 m-0 h-full max-w-[calc(100vw-32px)] flex-col border-0 border-l border-hairline bg-[var(--sheet-canvas)] p-0 text-ink shadow-[var(--shadow-popover)] open:flex"
    >
      {props.children}
    </dialog>
  );
}
