import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import type { ReactElement, ReactNode } from "react";

/**
 * A small panel that opens from a button and holds anything but a plain list of actions. It stands
 * outside the form its button is in, so Enter in a field of the panel does not submit that form.
 * With an `anchor` instead it hangs under a field (which keeps focus while typed in) or takes over
 * from a menu button when `returnFocus` is set.
 */
export function PopPanel(props: {
  readonly label: string;
  /** The button itself. It gets the click, the keys and `aria-expanded`. */
  readonly trigger?: ReactElement | undefined;
  readonly anchor?: HTMLElement | null | undefined;
  readonly returnFocus?: boolean | undefined;
  readonly children: ReactNode;
  readonly isOpen?: boolean | undefined;
  readonly onOpenChange?: ((isOpen: boolean) => void) | undefined;
  readonly side?: "top" | "bottom";
  readonly align?: "start" | "center" | "end";
  readonly className?: string;
}) {
  const { side = "bottom", align = "start", className = "w-[310px] p-1.5", anchor = null } = props;
  return (
    <Popover
      {...(props.isOpen !== undefined && { open: props.isOpen })}
      {...(props.onOpenChange !== undefined && { onOpenChange: props.onOpenChange })}
    >
      {props.trigger !== undefined && <PopoverTrigger render={props.trigger} />}
      <PopoverContent
        container={document.body}
        aria-label={props.label}
        {...(anchor !== null &&
          (props.returnFocus === true
            ? { anchor, finalFocus: anchor }
            : { anchor, initialFocus: "none" }))}
        side={side}
        align={align}
        sideOffset={8}
        collisionPadding={8}
        className={`airdust-no-drag airdust-popover-enter airdust-pop z-[70] outline-none ${className}`}
      >
        {props.children}
      </PopoverContent>
    </Popover>
  );
}
