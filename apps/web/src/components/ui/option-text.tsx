import { Check } from "lucide-react";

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
        {props.isChosen && <Check size={15} strokeWidth={2.5} aria-hidden="true" />}
      </span>
      <span className="mt-1 block text-[12px] leading-[17px] text-ink-secondary">
        {props.description}
      </span>
    </>
  );
}
