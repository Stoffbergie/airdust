/** Line across a conversation where a day, the unread messages or the replies start. */
export function ChatDividerLine(props: {
  readonly label: string;
  /** Said at the far end of the line. */
  readonly note?: string | undefined;
}) {
  return (
    <div className="flex items-center gap-3 py-[11px] text-[12px] leading-4 text-ink-muted">
      <span className="font-semibold">{props.label}</span>
      <span className="h-px flex-1 bg-hairline" />
      {props.note !== undefined && <span className="tabular-nums">{props.note}</span>}
    </div>
  );
}
