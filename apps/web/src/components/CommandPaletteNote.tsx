/**
 * One line in place of the rows. While waiting it stays away until the wait is long enough to
 * notice.
 */
export function CommandPaletteNote(props: { readonly text: string; readonly isWaiting?: boolean }) {
  return (
    <div
      className={`px-5 py-7 text-center text-[13.5px] text-ink-muted ${props.isWaiting === true ? "airdust-late" : ""}`}
    >
      {props.text}
    </div>
  );
}
