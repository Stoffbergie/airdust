import { Icon } from "../icons/icon.tsx";

/** The words of a choice in a card, with a tick when it is the chosen one. */
export function OptionText(props: {
  readonly title: string;
  readonly description: string;
  readonly isChosen: boolean;
}) {
  return (
    <>
      <span className="flex w-full items-center justify-between gap-2 text-[13.5px] font-semibold text-ink">
        {props.title}
        {props.isChosen && <Icon name="check" size="small" />}
      </span>
      <span className="mt-1 block text-[12px] leading-[17px] text-ink-secondary">
        {props.description}
      </span>
    </>
  );
}
