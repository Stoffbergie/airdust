import type { ReactNode, RefObject } from "react";

/** The part of a pane or a page that scrolls, with its parts under each other. */
export function PaneBody(props: {
  readonly paneRef?: RefObject<HTMLDivElement | null>;
  /** When it starts with a search field, which makes its own room and stays in sight. */
  readonly hasSearch?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div ref={props.paneRef} className="relative min-h-0 flex-1 overflow-y-auto">
      <div
        data-pane-content
        className={`flex flex-col gap-7 px-6 pb-6 ${props.hasSearch === true ? "" : "pt-[22px]"}`}
      >
        {props.children}
      </div>
    </div>
  );
}
