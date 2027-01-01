import { Radio, RadioGroup } from "@ui-sdk/react/radio";

import type { ThemeId } from "../../workspace/workspaceTypes.ts";
import { THEMES } from "./look.ts";

function ThemeSwatch({ id }: { readonly id: ThemeId }) {
  return (
    <span
      data-theme={id}
      aria-hidden="true"
      className="grid h-[70px] grid-cols-[30%_1fr] overflow-hidden rounded-[8px] bg-[var(--sheet-canvas)]"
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
      className="grid grid-cols-[repeat(auto-fit,minmax(88px,1fr))] gap-3 pt-1.5"
    >
      {THEMES.map((theme) => (
        <Radio
          key={theme.id}
          value={theme.id}
          className="flex cursor-pointer flex-col gap-[9px] rounded-[14px] bg-ink/4 p-2 text-center text-[13px] leading-[18px] font-medium text-ink-muted transition-colors hover:bg-soft data-[checked]:bg-soft-strong data-[checked]:font-semibold data-[checked]:text-ink"
        >
          <ThemeSwatch id={theme.id} />
          {theme.name}
        </Radio>
      ))}
    </RadioGroup>
  );
}
