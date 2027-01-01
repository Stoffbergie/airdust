import { Switch, SwitchThumb } from "@ui-sdk/react/switch";

interface ToggleSwitchProps {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly label: string;
  readonly disabled?: boolean;
  /** `sm` stands among the fields of a dialog, `md` at the end of a row. */
  readonly size?: "sm" | "md";
}

const SIZE_CLASSES = {
  sm: { track: "h-5 w-[34px]", thumb: "h-4 w-4 group-active:w-[19px]" },
  md: { track: "h-[22px] w-9", thumb: "h-[18px] w-[18px] group-active:w-[21px]" },
};

/** On or off, with an effect at once. */
export function ToggleSwitch({
  checked,
  onChange,
  label,
  disabled = false,
  size = "md",
}: ToggleSwitchProps) {
  const { track, thumb } = SIZE_CLASSES[size];
  return (
    <Switch
      checked={checked}
      onCheckedChange={onChange}
      aria-label={label}
      disabled={disabled}
      className={`group relative inline-flex shrink-0 cursor-pointer items-center rounded-full bg-[color-mix(in_oklab,var(--ink)_18%,transparent)] p-[2px] transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-45 data-[checked]:bg-accent ${track}`}
    >
      <SwitchThumb
        className={`rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.25)] transition-[transform,width] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] data-[checked]:translate-x-[14px] data-[checked]:bg-[var(--accent-fg)] group-active:data-[checked]:translate-x-[11px] ${thumb}`}
      />
    </Switch>
  );
}
