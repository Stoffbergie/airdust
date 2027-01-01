import { Icon } from "../icons/icon.tsx";

const STEP_BUTTON =
  "flex h-9 w-[34px] cursor-pointer items-center justify-center rounded-[10px] text-ink-secondary hover:bg-soft disabled:cursor-default disabled:opacity-40";

/** A number that goes up and down by one, said in words, like "2 copies". */
export function CountStepper(props: {
  readonly count: number;
  readonly most: number;
  readonly label: string;
  readonly fewerLabel: string;
  readonly moreLabel: string;
  readonly onChange: (count: number) => void;
}) {
  const { count, onChange } = props;
  return (
    <span className="flex items-center gap-0.5 rounded-[10px] bg-soft">
      <button
        type="button"
        aria-label={props.fewerLabel}
        disabled={count <= 1}
        onClick={() => onChange(count - 1)}
        className={STEP_BUTTON}
      >
        <Icon name="minus" size="small" />
      </button>
      <b
        aria-live="polite"
        className="min-w-[62px] text-center text-[14px] font-semibold tabular-nums"
      >
        {props.label}
      </b>
      <button
        type="button"
        aria-label={props.moreLabel}
        disabled={count >= props.most}
        onClick={() => onChange(count + 1)}
        className={STEP_BUTTON}
      >
        <Icon name="plus" size="small" />
      </button>
    </span>
  );
}
