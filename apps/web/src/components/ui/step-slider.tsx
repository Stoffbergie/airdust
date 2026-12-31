import {
  Slider,
  SliderControl,
  SliderIndicator,
  SliderThumb,
  SliderTrack,
} from "@ui-sdk/react/slider";
import { type ReactNode, useState } from "react";

interface StepSliderProps<Step extends number> {
  readonly ariaLabel: string;
  /** From left to right, each as far from the next, whatever they are worth. */
  readonly steps: ReadonlyArray<Step>;
  readonly value: Step;
  /** How a screen reader says a step. */
  readonly nameStep: (step: Step) => string;
  /** What stands at the end of the slider, also while the thumb moves. */
  readonly renderStep: (step: Step) => ReactNode;
  /** Called once the thumb is let go of. */
  readonly onChoose: (step: Step) => void;
}

/** One of a few amounts in order, picked by sliding. */
export function StepSlider<Step extends number>(props: StepSliderProps<Step>) {
  const { steps, value, nameStep } = props;
  const [movedTo, setMovedTo] = useState<Step>();
  const shown = movedTo ?? value;
  const readStep = (position: number) => steps[position] ?? value;
  return (
    <div className="flex shrink-0 items-center gap-3">
      <Slider
        value={steps.indexOf(shown)}
        max={steps.length - 1}
        thumbAlignment="edge"
        format={(position: number) => nameStep(readStep(position))}
        onValueChange={(position) => setMovedTo(readStep(position))}
        onValueCommit={(position) => {
          setMovedTo(undefined);
          props.onChoose(readStep(position));
        }}
        className="w-[190px]"
      >
        <SliderControl className="flex h-7 cursor-pointer touch-none items-center">
          <SliderTrack className="h-1 w-full rounded-full bg-soft-strong">
            <SliderIndicator className="h-full rounded-full bg-ink" />
            <SliderThumb
              aria-label={props.ariaLabel}
              className="top-1/2 size-5 -translate-y-1/2 rounded-full bg-white shadow-[var(--shadow-small)] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ink-muted"
            />
          </SliderTrack>
        </SliderControl>
      </Slider>
      <span className="flex w-[68px] justify-end text-[13.5px] font-semibold whitespace-nowrap text-ink tabular-nums">
        {props.renderStep(shown)}
      </span>
    </div>
  );
}
