import { SoftChoices } from "../../../ui/controls/soft-choices.tsx";
import { FieldRow } from "../../../ui/field-row.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";
import { PopMenu } from "../../../ui/popups/pop-menu.tsx";
import type { AccountSummary } from "../../../workspace/workspaceTypes.ts";
import { resolveAccountCalendarColor } from "../views/calendarColors.ts";

const MAX_IN_ROW = 4;

/** Says which account a calendar is of only when another one has the same name. */
function nameCalendar(calendar: AccountSummary, all: ReadonlyArray<AccountSummary>): string {
  const { displayName, label } = calendar;
  const isShared = all.filter((other) => other.displayName === displayName).length > 1;
  return isShared && label !== "" ? `${displayName} · ${label}` : displayName;
}

/** The first few calendars, with the chosen one always among them. */
function splitCalendars(calendars: ReadonlyArray<AccountSummary>, chosenId: string) {
  if (calendars.length <= MAX_IN_ROW) return { inRow: calendars, others: [] };
  const first = calendars.slice(0, MAX_IN_ROW - 1);
  const chosen = calendars.find(({ id }) => id === chosenId);
  const isShown = chosen === undefined || first.includes(chosen);
  const inRow = isShown ? first : [...first.slice(0, -1), chosen];
  const shown = new Set(inRow);
  return { inRow, others: calendars.filter((calendar) => !shown.has(calendar)) };
}

/** Which calendar the event goes in. An event that exists stays where it is. */
export function EventCalendarRow(props: {
  readonly calendars: ReadonlyArray<AccountSummary>;
  readonly chosenId: string;
  readonly onChange?: ((accountId: string) => void) | undefined;
}) {
  const { calendars, chosenId, onChange } = props;
  const { inRow, others } = splitCalendars(calendars, chosenId);
  return (
    <FieldRow icon={<Icon name="calendar" size="large" />}>
      {onChange === undefined &&
        calendars.map((calendar) => (
          <span
            key={calendar.id}
            className="inline-flex h-9 min-w-0 items-center gap-2 pl-1 text-[14px] font-semibold text-ink"
          >
            <span
              aria-hidden="true"
              className="h-[9px] w-[9px] shrink-0 rounded-full"
              style={{ background: resolveAccountCalendarColor(calendar, calendar.id) }}
            />
            <span className="truncate">{nameCalendar(calendar, calendars)}</span>
          </span>
        ))}
      {onChange !== undefined && (
        <SoftChoices
          label="Calendar"
          value={chosenId === "" ? null : chosenId}
          options={inRow.map((calendar) => ({
            id: calendar.id,
            name: nameCalendar(calendar, calendars),
            dotColor: resolveAccountCalendarColor(calendar, calendar.id),
          }))}
          onChange={onChange}
        />
      )}
      {onChange !== undefined && others.length > 0 && (
        <PopMenu
          label="More calendars"
          align="start"
          trigger={
            <button
              type="button"
              className="inline-flex h-9 cursor-pointer items-center rounded-[10px] px-[13px] text-[14px] font-medium text-ink-muted hover:text-ink aria-expanded:text-ink"
            >
              More
            </button>
          }
          items={others.map((calendar) => ({
            type: "item" as const,
            id: calendar.id,
            label: nameCalendar(calendar, calendars),
            icon: (
              <span
                className="h-[9px] w-[9px] rounded-full"
                style={{ background: resolveAccountCalendarColor(calendar, calendar.id) }}
              />
            ),
            onSelect: () => onChange(calendar.id),
          }))}
        />
      )}
    </FieldRow>
  );
}
