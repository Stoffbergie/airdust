import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";

import { Icon } from "../../ui/icons/icon.tsx";

/** The square tick box of a task in the calendar and under To do. */
export function TaskTick(props: {
  readonly label: string;
  readonly isDone: boolean;
  readonly onChange: (isDone: boolean) => void;
}) {
  return (
    <Checkbox
      checked={props.isDone}
      onCheckedChange={(next) => props.onChange(next === true)}
      aria-label={props.label}
      className="inline-flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded-[5px] bg-ink/15 text-accent-fg hover:bg-ink/25 data-[checked]:bg-accent"
    >
      <CheckboxIndicator className="inline-flex items-center justify-center">
        <Icon name="check" size="tiny" />
      </CheckboxIndicator>
    </Checkbox>
  );
}
