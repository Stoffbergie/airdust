import { useShortcutHint } from "@ui-sdk/react/shortcuts";
import { Toolbar, ToolbarButton } from "@ui-sdk/react/toolbar";
import { Search, SquarePen } from "lucide-react";

import { IconTooltip } from "./ui/icon-tooltip.tsx";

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
  const searchShortcut = useShortcutHint("mod+k");
  const composeShortcut = useShortcutHint("mod+n");

  return (
    <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-hairline pr-3 pl-4">
      <div className="flex min-w-0 items-baseline gap-2">
        <h1 className="truncate text-[18px] font-semibold tracking-[-0.02em] text-ink">{title}</h1>
        {count !== undefined && (
          <span className="text-[12.5px] font-normal text-ink-muted tabular-nums">{count}</span>
        )}
      </div>
      <Toolbar aria-label={`${title} actions`} className="inline-flex items-center gap-0.5">
        <IconTooltip label="Search" shortcut={searchShortcut.text}>
          <ToolbarButton
            onClick={onOpenSearch}
            aria-label="Search"
            className="airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] text-ink-secondary hover:bg-surface-hover hover:text-ink"
          >
            <Search size={15.5} strokeWidth={1.85} />
          </ToolbarButton>
        </IconTooltip>
        {showCompose && onOpenCompose !== undefined && (
          <IconTooltip label="New message" shortcut={composeShortcut.text}>
            <ToolbarButton
              onClick={onOpenCompose}
              aria-label="New message"
              className="airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] text-ink-secondary hover:bg-surface-hover hover:text-ink"
            >
              <SquarePen size={15.5} strokeWidth={1.85} />
            </ToolbarButton>
          </IconTooltip>
        )}
      </Toolbar>
    </header>
  );
}
