import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";
import { Check } from "lucide-react";

/** The round tick of a reminder or one of its steps. */
export function ReminderTick(props: {
  readonly label: string;
  readonly isDone: boolean;
  readonly isDisabled?: boolean;
  readonly onChange: (isDone: boolean) => void;
  readonly className?: string;
}) {
  return (
    <Checkbox
      checked={props.isDone}
      disabled={props.isDisabled === true}
      onCheckedChange={(next) => props.onChange(next === true)}
      aria-label={props.label}
      className={`inline-flex h-[18px] w-[18px] shrink-0 cursor-pointer items-center justify-center rounded-full border-[1.5px] border-ink-muted text-accent-fg transition-colors duration-100 hover:border-ink data-[checked]:border-accent data-[checked]:bg-accent data-[disabled]:cursor-default ${props.className ?? ""}`}
    >
      <CheckboxIndicator className="inline-flex items-center justify-center">
        <Check size={11} strokeWidth={3.5} aria-hidden="true" />
      </CheckboxIndicator>
    </Checkbox>
  );
}
