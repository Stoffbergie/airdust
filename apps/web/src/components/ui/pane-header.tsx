import { WindowLead } from "./window-lead.tsx";

/** Top line of a full pane: its title, led by the sidebar toggle when `onShowSidebar` is given. */
export function PaneHeader({
  title,
  onShowSidebar,
  children,
}: {
  readonly title: string;
  readonly onShowSidebar?: (() => void) | undefined;
  readonly children?: React.ReactNode;
}) {
  return (
    <header className="flex h-topline shrink-0 items-center gap-3 border-b border-hairline px-reader pt-topline-pad app-drag">
      {onShowSidebar ? <WindowLead onShowSidebar={onShowSidebar} /> : null}
      <h1 className="min-w-0 flex-1 truncate text-title text-fg">{title}</h1>
      {children}
    </header>
  );
}
