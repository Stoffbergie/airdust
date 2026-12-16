import { Switch, SwitchThumb } from "@ui-sdk/react/switch";

interface ToggleSwitchProps {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly label: string;
  readonly disabled?: boolean;
}

export function ToggleSwitch({ checked, onChange, label, disabled = false }: ToggleSwitchProps) {
  return (
    <Switch
      checked={checked}
      onCheckedChange={onChange}
      aria-label={label}
      disabled={disabled}
      className="group relative inline-flex h-[19px] w-[34px] shrink-0 cursor-pointer items-center rounded-full bg-[var(--switch-off)] p-[2px] transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-45 data-[checked]:bg-accent"
    >
      <SwitchThumb className="h-[15px] w-[15px] rounded-full bg-white shadow-[0_1px_2px_rgba(26,26,24,0.24)] transition-[transform,width] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] group-active:w-[18px] data-[checked]:translate-x-[15px] data-[checked]:bg-[var(--accent-fg)] group-active:data-[checked]:translate-x-[12px]" />
    </Switch>
  );
}
