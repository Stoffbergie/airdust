/** Opens the whole list of a part of the details in place, and folds it again. */
export function ShowAllButton(props: {
  /** How many there are, such as `All 14`. */
  readonly label: string;
  /** What there are more of, for a screen reader. */
  readonly what: string;
  readonly isOpen: boolean;
  readonly onToggle: () => void;
}) {
  const { label, what, isOpen } = props;
  return (
    <button
      type="button"
      aria-expanded={isOpen}
      aria-label={isOpen ? `Show fewer ${what}` : `${label} ${what}`}
      onClick={props.onToggle}
      className="shrink-0 cursor-pointer rounded-[6px] tabular-nums hover:text-ink"
    >
      {isOpen ? "Fewer" : label}
    </button>
  );
}
