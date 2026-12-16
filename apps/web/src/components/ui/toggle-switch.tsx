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
      className="relative inline-flex h-[19px] w-[34px] shrink-0 cursor-pointer items-center rounded-full bg-[var(--switch-off)] p-[2px] transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50 data-[checked]:bg-accent"
    >
      <SwitchThumb className="h-[15px] w-[15px] rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.22)] transition-transform duration-150 data-[checked]:translate-x-[15px]" />
    </Switch>
  );
}
