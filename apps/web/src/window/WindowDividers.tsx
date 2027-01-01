import { PaneDivider } from "../ui/pane-divider.tsx";
import type { useAirdustWorkspace } from "../workspace/useAirdustWorkspace.ts";

/** The dividers between the sidebar, the list and what is open. They come after the top bars. */
export function WindowDividers({ ws }: { readonly ws: ReturnType<typeof useAirdustWorkspace> }) {
  const hasList =
    ws.snapshot !== null &&
    ws.lobbyCall === null &&
    ws.section !== "outbox" &&
    ws.section !== "back-online" &&
    (ws.section !== "calendar" || ws.calendarList.isOpen);
  return (
    <>
      {ws.sidebarOpen && (
        <div className="pointer-events-none absolute inset-0 col-[1/2] row-[1/2]">
          <PaneDivider
            pane="sidebar"
            label="Resize sidebar"
            edge="right"
            className="airdust-window-divider"
          />
        </div>
      )}
      {hasList && (
        <div className="pointer-events-none absolute inset-0 col-[2/3] row-[1/2]">
          <PaneDivider
            pane="list"
            label="Resize list"
            edge="right"
            className="airdust-window-divider"
          />
        </div>
      )}
    </>
  );
}
