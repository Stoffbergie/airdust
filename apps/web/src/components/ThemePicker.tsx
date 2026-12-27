import { Radio, RadioGroup } from "@ui-sdk/react/radio";

import { THEMES } from "../lib/look.ts";
import type { ThemeId } from "../lib/workspaceTypes.ts";

function ThemeSwatch({ id }: { readonly id: ThemeId }) {
  return (
    <span
      data-theme={id}
      aria-hidden="true"
      className="grid h-[70px] grid-cols-[30%_1fr] overflow-hidden rounded-[12px] bg-[var(--sheet-canvas)] shadow-[0_0_0_1px_color-mix(in_oklab,var(--ink)_12%,transparent)] transition-shadow group-hover:shadow-[0_0_0_1px_color-mix(in_oklab,var(--ink)_30%,transparent)] group-data-[checked]:shadow-none group-data-[checked]:outline-2 group-data-[checked]:outline-offset-2 group-data-[checked]:outline-[var(--accent)]"
    >
      <span className="flex flex-col gap-[5px] bg-[var(--sidebar-bg)] px-2 py-2.5">
        <span className="h-1 rounded-[2px] bg-[var(--sidebar-muted)] opacity-55" />
        <span className="h-1 rounded-[2px] bg-[var(--sidebar-muted)] opacity-40" />
        <span className="h-1 rounded-[2px] bg-[var(--sidebar-muted)] opacity-40" />
      </span>
      <span className="flex flex-col gap-[5px] px-2 py-2.5">
        <span className="h-1 w-[46%] rounded-[2px] bg-[var(--accent)]" />
        <span className="h-1 rounded-[2px] bg-[var(--ink)] opacity-22" />
        <span className="h-1 w-4/5 rounded-[2px] bg-[var(--ink)] opacity-22" />
        <span className="h-1 w-[62%] rounded-[2px] bg-[var(--ink)] opacity-22" />
      </span>
    </span>
  );
}

/** The five themes side by side, each drawn in its own colours, light or dark like the app. */
export function ThemePicker(props: {
  readonly value: ThemeId;
  readonly onChange: (theme: ThemeId) => void;
}) {
  return (
    <RadioGroup
      aria-label="Theme"
      value={props.value}
      onValueChange={(next) => {
        if (next !== null) props.onChange(next);
      }}
      className="grid grid-cols-5 gap-3 pt-1.5"
    >
      {THEMES.map((theme) => (
        <Radio
          key={theme.id}
          value={theme.id}
          className="group flex cursor-pointer flex-col gap-[9px] rounded-[14px] text-center text-[13px] leading-[18px] font-medium text-ink-muted data-[checked]:font-semibold data-[checked]:text-ink"
        >
          <ThemeSwatch id={theme.id} />
          {theme.name}
        </Radio>
      ))}
    </RadioGroup>
  );
}
