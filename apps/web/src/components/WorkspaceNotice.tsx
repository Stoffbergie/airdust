import type { FailureNotice } from "../lib/notices.ts";
import { FailureText } from "./FailureText.tsx";

/** One quiet line along the bottom of the window, only while Airdust itself cannot keep up. */
export function WorkspaceNotice({ notice }: { readonly notice: FailureNotice | null }) {
  if (notice === null) return null;
  return (
    <div
      role="status"
      className="airdust-sheet-list col-span-full flex items-center justify-center border-t border-hairline px-4 py-2 text-[12.5px] text-ink-secondary"
    >
      <FailureText notice={notice} />
    </div>
  );
}
