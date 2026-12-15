import { IconButton } from "./icon-button.tsx";
import { SidebarToggleGlyph } from "./icons.tsx";

/**
 * Start of a pane's top line while the sidebar is folded: room for the macOS window buttons, then
 * the toggle.
 */
export function WindowLead({ onShowSidebar }: { readonly onShowSidebar: () => void }) {
  const isDesktop = typeof window !== "undefined" && window.teamdustDesktop !== undefined;
  return (
    <div className="flex shrink-0 items-center gap-3.5">
      {isDesktop ? <span className="h-3 w-window-buttons shrink-0" aria-hidden="true" /> : null}
      <IconButton label="Show sidebar" onClick={onShowSidebar}>
        <SidebarToggleGlyph />
      </IconButton>
    </div>
  );
}
