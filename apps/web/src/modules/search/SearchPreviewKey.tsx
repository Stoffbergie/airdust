import { Icon } from "../../ui/icons/icon.tsx";

/**
 * Stands where the selected line had its time: the arrow that opens or closes the preview. The
 * cursor stays in the search field when it is clicked.
 */
export function SearchPreviewKey(props: {
  readonly isOpen: boolean;
  readonly onToggle: () => void;
}) {
  const { isOpen, onToggle } = props;
  const arrow = isOpen ? "arrow-left" : "arrow-right";
  return (
    <span
      aria-hidden="true"
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
      className="-mr-1 ml-auto flex shrink-0 items-center gap-2 text-[13px] text-ink-muted"
    >
      {!isOpen && "Preview"}
      <span className="flex h-[22px] w-[22px] items-center justify-center rounded-[6px] bg-soft-strong text-ink">
        <Icon name={arrow} size="small" />
      </span>
    </span>
  );
}
