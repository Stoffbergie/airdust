import type { LucideProps } from "lucide-react";

/** Action icons: 16px with the family's heavier stroke. */
export const ICON: LucideProps = { size: 16, strokeWidth: 2.2, absoluteStrokeWidth: false };

/** Icons inside small buttons and beside words. */
export const SMALL_ICON: LucideProps = { size: 14, strokeWidth: 2.2 };

/** Row markers beside a timestamp. */
export const MARKER_ICON: LucideProps = { size: 13, strokeWidth: 2.2 };

/** Window with a sidebar, drawn to match the action icons. */
export function SidebarToggleGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <rect
        x="1.75"
        y="2.75"
        width="12.5"
        height="10.5"
        rx="2.25"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <path d="M6 3v10" fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}
