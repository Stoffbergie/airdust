import { ChevronDown } from "lucide-react";
import type { RefObject } from "react";

import { nameWay, type Way } from "../../lib/newMessage/recipients.ts";
import { PopMenu } from "../ui/pop-menu.tsx";
import { SourceBrandIcon } from "../ui/source-brand-icon.tsx";

const BUTTON =
  "inline-flex h-[34px] shrink-0 items-center gap-2 rounded-[10px] bg-soft px-2.5 text-[13.5px] font-medium text-ink";

function WayIcon({ way }: { readonly way: Way }) {
  return <SourceBrandIcon kind={way.kind === "mail" ? "mail" : way.source} size={18} />;
}

/** The app a message goes out with. Pressing it lists the others these people can be reached by. */
export function WayMenu(props: {
  readonly way: Way;
  readonly ways: ReadonlyArray<Way>;
  readonly isForOne: boolean;
  /** The text box, which gets the cursor back. */
  readonly boxRef: RefObject<HTMLElement | null>;
  readonly onChoose: (wayKey: string) => void;
}) {
  const { way, ways } = props;
  if (ways.length < 2) {
    return (
      <span className={BUTTON}>
        <WayIcon way={way} />
        {nameWay(way)}
      </span>
    );
  }
  return (
    <PopMenu
      label="Send with"
      align="start"
      widthClass="w-[300px]"
      finalFocus={() => props.boxRef.current}
      trigger={
        <button
          type="button"
          aria-label={`Send with ${nameWay(way)}`}
          className={`airdust-press cursor-pointer hover:bg-soft-strong aria-expanded:bg-soft-strong ${BUTTON}`}
        >
          <WayIcon way={way} />
          {nameWay(way)}
          <ChevronDown size={14} strokeWidth={2} aria-hidden="true" className="text-ink-muted" />
        </button>
      }
      items={ways.map((option) => {
        const address = props.isForOne && option.kind === "mail" ? option.email : undefined;
        return {
          type: "item",
          id: option.key,
          label: nameWay(option),
          note: option.kind === "chat" ? option.workspaceName : address,
          icon: <WayIcon way={option} />,
          isChosen: option.key === way.key,
          onSelect: () => props.onChoose(option.key),
        };
      })}
    />
  );
}
