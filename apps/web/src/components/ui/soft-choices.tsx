import { Radio, RadioGroup } from "@ui-sdk/react/radio";
import type { ReactNode } from "react";

import { SoftChoice } from "./soft-choice.tsx";

/**
 * A few choices that stand in the open, of which one holds, like the calendar of an event. They are
 * one stop for Tab, and the arrow keys choose. Use `SoftChoice` alone when several can be on.
 */
export function SoftChoices(props: {
  readonly label: string;
  /** The id of the choice that holds, or null when nothing is chosen yet. */
  readonly value: string | null;
  readonly options: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly dotColor?: string | undefined;
    readonly icon?: ReactNode;
  }>;
  readonly onChange: (id: string) => void;
}) {
  return (
    <RadioGroup
      aria-label={props.label}
      value={props.value}
      onValueChange={(id) => {
        if (id !== null) props.onChange(id);
      }}
      className="flex min-w-0 flex-wrap items-center gap-1.5"
    >
      {props.options.map(({ id, name, dotColor, icon }) => (
        <Radio
          key={id}
          value={id}
          render={
            <SoftChoice isOn={id === props.value} aria-pressed={undefined} dotColor={dotColor}>
              {icon}
              {name}
            </SoftChoice>
          }
        />
      ))}
    </RadioGroup>
  );
}
