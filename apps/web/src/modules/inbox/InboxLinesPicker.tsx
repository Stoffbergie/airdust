import { Radio, RadioGroup } from "@ui-sdk/react/radio";

import { INBOX_LINES, type InboxLines } from "../settings/look.ts";

const DRAWN_ROWS: Record<
  InboxLines,
  ReadonlyArray<{ readonly name: number; readonly words: number }>
> = {
  two: [
    { name: 70, words: 128 },
    { name: 54, words: 104 },
    { name: 84, words: 118 },
  ],
  one: [
    { name: 44, words: 92 },
    { name: 58, words: 70 },
    { name: 38, words: 100 },
    { name: 52, words: 84 },
    { name: 46, words: 62 },
  ],
};

function DrawnList({ lines }: { readonly lines: InboxLines }) {
  const isTwo = lines === "two";
  return (
    <span
      aria-hidden="true"
      className="grid h-[104px] content-center gap-[11px] overflow-hidden rounded-[9px] bg-[var(--sheet-canvas)] px-[min(18px,8%)]"
    >
      {DRAWN_ROWS[lines].map((row) => (
        <span key={row.name} className="flex min-w-0 items-center gap-[9px]">
          <span
            className={`shrink-0 rounded-full bg-ink/25 ${isTwo ? "h-5 w-5" : "h-2.5 w-2.5"}`}
          />
          <span
            className={
              isTwo ? "grid min-w-0 grid-cols-1 gap-1.5" : "flex min-w-0 items-center gap-[9px]"
            }
          >
            <span
              className="h-[5px] max-w-full rounded-full bg-ink/55"
              style={{ width: row.name }}
            />
            <span
              className="h-[5px] max-w-full rounded-full bg-ink/20"
              style={{ width: row.words }}
            />
          </span>
        </span>
      ))}
    </span>
  );
}

/** One or two lines for everything in the inbox, each drawn the way the list will look. */
export function InboxLinesPicker(props: {
  readonly value: InboxLines;
  readonly onChange: (lines: InboxLines) => void;
}) {
  return (
    <RadioGroup
      aria-label="Chats list"
      value={props.value}
      onValueChange={(next) => {
        if (next !== null) props.onChange(next);
      }}
      className="grid grid-cols-2 gap-3"
    >
      {INBOX_LINES.map((option) => (
        <Radio
          key={option.value}
          value={option.value}
          className="flex cursor-pointer flex-col gap-2 rounded-[14px] bg-ink/4 p-2 text-center text-[13px] leading-[18px] font-medium text-ink-muted transition-colors hover:bg-soft data-[checked]:bg-soft-strong data-[checked]:font-semibold data-[checked]:text-ink"
        >
          <DrawnList lines={option.value} />
          {option.label}
        </Radio>
      ))}
    </RadioGroup>
  );
}
