import { createPortal } from "react-dom";

/**
 * Lets a press on an empty header close what is open beside it. macOS keeps such a press to itself,
 * to move the window, unless something that is no title bar covers the header.
 */
export function HeaderCover() {
  return createPortal(
    <div aria-hidden="true" className="airdust-no-drag pointer-events-none fixed inset-0" />,
    document.body,
  );
}
