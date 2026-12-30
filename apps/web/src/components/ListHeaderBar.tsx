import { useShortcutHint } from "@ui-sdk/react/shortcuts";
import { Toolbar, ToolbarButton } from "@ui-sdk/react/toolbar";
import { Search, SquarePen } from "lucide-react";

import { HeaderWords } from "./ui/header-words.tsx";
import { IconTooltip } from "./ui/icon-tooltip.tsx";

interface ListHeaderBarProps {
  readonly title: string;
  /** Tells lists with the same title apart. */
  readonly page?: string | undefined;
  readonly subtitle?: string | null | undefined;
  readonly showCompose?: boolean | undefined;
  readonly composeLabel?: string | undefined;
  readonly onOpenSearch: () => void;
  readonly onOpenCompose?: (() => void) | undefined;
}

export function ListHeaderBar({
  title,
  page = title,
  subtitle = null,
  showCompose = true,
  composeLabel = "New message",
  onOpenSearch,
  onOpenCompose,
}: ListHeaderBarProps) {
  const searchShortcut = useShortcutHint("mod+k");
  const composeShortcut = useShortcutHint("mod+n");

  return (
    <header className="airdust-drag-region flex h-[54px] shrink-0 items-center justify-between gap-2 border-b border-hairline pr-3 pl-[18px]">
      <h1 className="flex min-w-0 flex-auto items-baseline gap-1.5 text-[18px] font-[650] tracking-[-0.02em] text-ink">
        <span title={title} className="min-w-0 truncate">
          {title}
        </span>
        {subtitle !== null && subtitle.length > 0 && (
          <span
            title={subtitle}
            className="min-w-0 shrink-[999] truncate text-[14px] font-medium tracking-[-0.01em] text-ink-muted"
          >
            · {subtitle}
          </span>
        )}
      </h1>
      <HeaderWords level="list" page={page} />
      <Toolbar
        aria-label={`${title} actions`}
        className="inline-flex shrink-0 items-center gap-0.5"
      >
        <IconTooltip label="Search" shortcut={searchShortcut.text}>
          <ToolbarButton
            onClick={onOpenSearch}
            aria-label="Search"
            className="airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] text-[var(--toolbar-icon)] hover:bg-surface-selected hover:text-ink"
          >
            <Search size={15.5} strokeWidth={1.85} />
          </ToolbarButton>
        </IconTooltip>
        {showCompose && onOpenCompose !== undefined && (
          <IconTooltip label={composeLabel} shortcut={composeShortcut.text}>
            <ToolbarButton
              onClick={onOpenCompose}
              aria-label={composeLabel}
              className="airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] text-[var(--toolbar-icon)] hover:bg-surface-selected hover:text-ink"
            >
              <SquarePen size={15.5} strokeWidth={1.85} />
            </ToolbarButton>
          </IconTooltip>
        )}
      </Toolbar>
    </header>
  );
}
