/** How many links, photos or files are read at most. */
export const MOST_SHARED_READ = 200;

/** Opens the page with the whole list of a part of the details. */
export function ShowAllButton(props: {
  readonly count: number;
  /** Whether there can be older ones that are not in the list. */
  readonly isOnlyLatest?: boolean;
  /** What there are more of, for a screen reader. */
  readonly what: string;
  readonly onClick: () => void;
}) {
  const { count, isOnlyLatest = false, what } = props;
  const label = `${isOnlyLatest ? "Latest" : "All"} ${String(count)}`;
  return (
    <button
      type="button"
      aria-label={`${label} ${what}`}
      onClick={props.onClick}
      className="-mx-2 shrink-0 cursor-pointer rounded-[7px] px-2 py-0.5 tabular-nums hover:bg-soft hover:text-ink"
    >
      {label}
    </button>
  );
}
