import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import {
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";

import { DISMISS_MENUS_EVENT } from "./menu-entry.tsx";

/**
 * A small panel that opens from a button and holds anything but a plain list of actions. It stands
 * outside the form its button is in, so Enter in a field of the panel does not submit that form.
 * With an `anchor` instead it hangs under a field, which keeps the focus while it is typed in.
 */
export function PopPanel(props: {
  readonly label: string;
  /** The button itself. It gets the click, the keys and `aria-expanded`. */
  readonly trigger?: ReactElement | undefined;
  readonly anchor?: HTMLElement | null | undefined;
  /** Has the panel take the focus from its anchor while it is open, as it does from a trigger. */
  readonly takesFocus?: boolean | undefined;
  readonly children: ReactNode;
  readonly isOpen?: boolean | undefined;
  readonly onOpenChange?: ((isOpen: boolean) => void) | undefined;
  readonly openOnHover?: boolean | undefined;
  /** False when another panel takes over: the button would pull the focus away from that one. */
  readonly returnsFocus?: boolean | undefined;
  /**
   * Runs before a click opens the panel. `preventDefault` leaves the panel as it is, and closed
   * until the pointer comes back.
   */
  readonly onTriggerClick?: ((event: MouseEvent<HTMLElement>) => void) | undefined;
  readonly onTriggerPointerEnter?: (() => void) | undefined;
  readonly onTriggerFocus?: (() => void) | undefined;
  readonly side?: "top" | "bottom";
  readonly align?: "start" | "center" | "end";
  readonly className?: string;
}) {
  const { side = "bottom", align = "start", className = "w-[310px] p-1.5", anchor = null } = props;
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const isPressedRef = useRef(false);
  const openStateRef = useRef({ isOpen: props.isOpen, onOpenChange: props.onOpenChange });
  useEffect(() => {
    openStateRef.current = { isOpen: props.isOpen, onOpenChange: props.onOpenChange };
  }, [props.isOpen, props.onOpenChange]);
  useEffect(() => {
    const onDismiss = () => {
      setUncontrolledOpen(false);
      if (openStateRef.current.isOpen === true) openStateRef.current.onOpenChange?.(false);
    };
    window.addEventListener(DISMISS_MENUS_EVENT, onDismiss);
    return () => window.removeEventListener(DISMISS_MENUS_EVENT, onDismiss);
  }, []);
  const handleOpenChange = (next: boolean) => {
    if (next && isPressedRef.current) return;
    if (props.isOpen === undefined) setUncontrolledOpen(next);
    props.onOpenChange?.(next);
  };
  return (
    <Popover
      open={props.isOpen ?? uncontrolledOpen}
      onOpenChange={handleOpenChange}
      {...(props.openOnHover === true && { openOnHover: true, delay: 200, closeDelay: 180 })}
    >
      {props.trigger !== undefined && (
        <PopoverTrigger
          render={props.trigger}
          onClick={(event) => {
            props.onTriggerClick?.(event);
            isPressedRef.current = event.defaultPrevented;
          }}
          onPointerEnter={() => {
            isPressedRef.current = false;
            props.onTriggerPointerEnter?.();
          }}
          onFocus={props.onTriggerFocus}
        />
      )}
      <PopoverContent
        container={document.body}
        aria-label={props.label}
        {...(anchor !== null && { anchor })}
        {...(anchor !== null &&
          (props.takesFocus === true ? { finalFocus: anchor } : { initialFocus: "none" }))}
        {...(props.returnsFocus === false && { finalFocus: "none" })}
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
