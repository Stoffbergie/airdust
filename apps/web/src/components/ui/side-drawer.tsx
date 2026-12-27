import type { ReactNode } from "react";

/** Panel on the right edge. Slides both ways, and turns around from where it is when interrupted. */
export function SideDrawer(props: {
  readonly isOpen: boolean;
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <dialog
      open={props.isOpen}
      inert={!props.isOpen}
      aria-label={props.label}
      className="airdust-side-drawer airdust-raised fixed inset-y-0 right-0 left-auto z-40 m-0 h-full w-[var(--chosen-event,388px)] max-w-[calc(100vw-64px)] flex-col border-0 p-0 open:flex"
    >
      {props.children}
    </dialog>
  );
}
