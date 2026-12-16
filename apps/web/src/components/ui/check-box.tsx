import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";
import { Check } from "lucide-react";

interface CheckBoxProps {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly label: string;
  readonly disabled?: boolean;
}

export function CheckBox({ checked, onChange, label, disabled = false }: CheckBoxProps) {
  return (
    <Checkbox
      checked={checked}
      onCheckedChange={(next) => onChange(next === true)}
      aria-label={label}
      disabled={disabled}
      className="inline-flex h-[17px] w-[17px] shrink-0 cursor-pointer items-center justify-center rounded-[5px] border border-hairline-strong bg-[var(--sheet-canvas)] text-accent-fg transition-colors duration-100 disabled:cursor-not-allowed data-[checked]:border-accent data-[checked]:bg-accent"
    >
      <CheckboxIndicator className="inline-flex items-center justify-center">
        <Check size={11} strokeWidth={3} aria-hidden="true" />
      </CheckboxIndicator>
    </Checkbox>
  );
}
