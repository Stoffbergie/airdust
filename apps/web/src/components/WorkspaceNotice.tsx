/** Single quiet bar along the bottom of the window, drawn only while something needs attention. */
export function WorkspaceNotice({ message }: { readonly message: string | null }) {
  if (message === null) return null;
  return (
    <div
      role="status"
      className="airdust-sheet-list col-span-full border-t border-hairline px-4 py-2 text-center text-[12.5px] text-ink-secondary"
    >
      {message}
    </div>
  );
}
