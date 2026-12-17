import { ChevronDown, ChevronRight } from "lucide-react";
import { useState } from "react";

import {
  buildCalendarSidebarGroups,
  type CalendarSidebarGroup,
  resolveAccountCalendarColor,
} from "../lib/calendarColors.ts";
import type { AccountSummary } from "../lib/workspaceTypes.ts";
import { CheckBox } from "./ui/check-box.tsx";

function countDuplicateNames(calAccounts: ReadonlyArray<AccountSummary>): Set<string> {
  const counts = new Map<string, number>();
  for (const cal of calAccounts) {
    const key = cal.displayName.trim().toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const dupes = new Set<string>();
  for (const [key, count] of counts) {
    if (count > 1) dupes.add(key);
  }
  return dupes;
}

function CalendarToggleItem(props: {
  readonly cal: AccountSummary;
  readonly checked: boolean;
  readonly showSource: boolean;
  readonly compact?: boolean | undefined;
  readonly onToggle: () => void;
}) {
  const { cal, checked, showSource, compact = false, onToggle } = props;
  const color = resolveAccountCalendarColor(cal, cal.id);
  const cls = compact
    ? "flex cursor-pointer items-center gap-2 rounded-[7px] px-2 py-1 text-[12.5px] text-ink hover:bg-surface-hover"
    : "flex cursor-pointer items-center gap-2.5 rounded-[7px] px-2 py-1.5 text-[13px] text-ink hover:bg-surface-hover";
  return (
    <label title={`${cal.displayName} · ${cal.label}`} className={cls}>
      <CheckBox checked={checked} onChange={onToggle} label={cal.displayName} accentColor={color} />
      <span className="min-w-0 flex-1 truncate">{cal.displayName}</span>
      {showSource && <span className="shrink-0 text-[10.5px] text-ink-muted">{cal.label}</span>}
    </label>
  );
}

function CalendarGroupRow(props: {
  readonly group: CalendarSidebarGroup;
  readonly expanded: boolean;
  readonly duplicateNames: ReadonlySet<string>;
  readonly hiddenAccountIds: ReadonlySet<string>;
  readonly onToggleExpand: () => void;
  readonly onToggleAccountCal: (accountId: string) => void;
  readonly onSetAccountsVisible: (accountIds: ReadonlyArray<string>, visible: boolean) => void;
}) {
  const { group } = props;
  if (group.items.length === 1) {
    const cal = group.items[0];
    if (cal === undefined) return null;
    const isDupe = props.duplicateNames.has(cal.displayName.trim().toLowerCase());
    const showSource = isDupe && cal.label.toLowerCase() !== cal.displayName.toLowerCase();
    return (
      <CalendarToggleItem
        cal={cal}
        checked={!props.hiddenAccountIds.has(cal.id)}
        showSource={showSource}
        onToggle={() => props.onToggleAccountCal(cal.id)}
      />
    );
  }

  const ids = group.items.map((cal) => cal.id);
  const enabledCount = group.items.filter((cal) => !props.hiddenAccountIds.has(cal.id)).length;
  const allEnabled = enabledCount === group.items.length;

  return (
    <div className="space-y-0.5">
      <div className="flex items-center justify-between gap-1 rounded-[7px] px-1.5 py-1 hover:bg-surface-hover">
        <button
          type="button"
          onClick={props.onToggleExpand}
          aria-expanded={props.expanded}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
        >
          {props.expanded ? (
            <ChevronDown size={13} className="shrink-0 text-ink-muted" />
          ) : (
            <ChevronRight size={13} className="shrink-0 text-ink-muted" />
          )}
          <span className="truncate text-[12.5px] font-medium text-ink">{group.heading}</span>
          <span className="shrink-0 text-[11px] text-ink-muted tabular-nums">
            {String(enabledCount)}/{String(group.items.length)}
          </span>
        </button>
        <button
          type="button"
          onClick={() => props.onSetAccountsVisible(ids, !allEnabled)}
          className="shrink-0 cursor-pointer rounded-[5px] px-1.5 py-0.5 text-[11px] font-medium text-ink-muted hover:bg-surface-selected hover:text-ink"
        >
          {allEnabled ? "Hide all" : "Enable all"}
        </button>
      </div>
      {props.expanded && (
        <div className="space-y-0.5 pl-4">
          {group.items.map((cal) => {
            const isDupe = props.duplicateNames.has(cal.displayName.trim().toLowerCase());
            const showSource = isDupe && cal.label.toLowerCase() !== cal.displayName.toLowerCase();
            return (
              <CalendarToggleItem
                key={cal.id}
                cal={cal}
                checked={!props.hiddenAccountIds.has(cal.id)}
                showSource={showSource}
                compact
                onToggle={() => props.onToggleAccountCal(cal.id)}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Collapsible account-grouped live calendar toggle list with enabled counts and bulk toggles. */
export function CalendarSidebarGroups(props: {
  readonly calAccounts: ReadonlyArray<AccountSummary>;
  readonly hiddenAccountIds: ReadonlySet<string>;
  readonly onToggleAccountCal: (accountId: string) => void;
  readonly onSetAccountsVisible: (accountIds: ReadonlyArray<string>, visible: boolean) => void;
}) {
  const groups = buildCalendarSidebarGroups(props.calAccounts);
  const duplicateNames = countDuplicateNames(props.calAccounts);
  const [expandedGroups, setExpandedGroups] = useState<ReadonlySet<string>>(() => new Set());

  const toggleGroup = (id: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="space-y-1">
      {groups.map((group) => (
        <CalendarGroupRow
          key={group.id}
          group={group}
          expanded={expandedGroups.has(group.id)}
          duplicateNames={duplicateNames}
          hiddenAccountIds={props.hiddenAccountIds}
          onToggleExpand={() => toggleGroup(group.id)}
          onToggleAccountCal={props.onToggleAccountCal}
          onSetAccountsVisible={props.onSetAccountsVisible}
        />
      ))}
    </div>
  );
}
