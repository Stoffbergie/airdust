/** Leads to a message that is not in view, from above the message box. */
export function ChatNotice(props: {
  readonly title: string;
  readonly text: string;
  readonly onOpen: () => void;
}) {
  return (
    <button
      type="button"
      onClick={props.onOpen}
      className="airdust-press mx-auto mb-2 flex max-w-[668px] cursor-pointer gap-1.5 rounded-[8px] bg-soft px-3 py-1.5 text-[12.5px] text-ink hover:bg-soft-strong"
    >
      <span className="shrink-0 font-medium">{props.title}</span>
      <span className="truncate text-ink-secondary">{props.text}</span>
    </button>
  );
}
