import { useShortcutHint } from "@ui-sdk/react/shortcuts";
import { Toolbar, ToolbarButton } from "@ui-sdk/react/toolbar";
import { Search, SquarePen } from "lucide-react";

interface ListHeaderBarProps {
  readonly title: string;
  readonly count?: number | undefined;
  readonly showCompose?: boolean | undefined;
  readonly onOpenSearch: () => void;
  readonly onOpenCompose?: (() => void) | undefined;
}

export function ListHeaderBar({
  title,
  count,
  showCompose = true,
  onOpenSearch,
  onOpenCompose,
}: ListHeaderBarProps) {
  const searchHint = useShortcutHint("mod+k");
  const composeHint = useShortcutHint("mod+n");

  return (
    <header className="flex h-[54px] shrink-0 items-center justify-between pr-3 pl-[18px]">
      <div className="flex min-w-0 items-baseline gap-2">
        <h1 className="text-[19px] font-semibold tracking-[-0.02em] text-ink">{title}</h1>
        {count !== undefined && count > 0 && (
          <span className="text-[13px] text-ink-muted tabular-nums">{count}</span>
        )}
      </div>
      <Toolbar
        aria-label={`${title} actions`}
        className="inline-flex shrink-0 items-center gap-0.5"
      >
        <ToolbarButton
          onClick={onOpenSearch}
          aria-label="Search"
          aria-keyshortcuts={searchHint.ariaKeyshortcuts}
          title={`Search (${searchHint.text})`}
          className="airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] text-ink-secondary hover:bg-surface-hover hover:text-ink"
        >
          <Search size={16} strokeWidth={2} aria-hidden="true" />
        </ToolbarButton>
        {showCompose && onOpenCompose !== undefined && (
          <ToolbarButton
            onClick={onOpenCompose}
            aria-label="New message"
            aria-keyshortcuts={composeHint.ariaKeyshortcuts}
            title={`New message (${composeHint.text})`}
            className="airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] text-ink hover:bg-surface-hover"
          >
            <SquarePen size={16} strokeWidth={2} aria-hidden="true" />
          </ToolbarButton>
        )}
      </Toolbar>
    </header>
  );
}
