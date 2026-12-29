import type { ReactNode, Ref } from "react";

interface FirstRunButtonProps {
  readonly buttonRef?: Ref<HTMLButtonElement> | undefined;
  readonly isQuiet?: boolean;
  readonly isMain?: boolean;
  readonly isDisabled?: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}

/** A button of the welcome. The main one of a step has the focus, so Enter goes on. */
export function FirstRunButton({
  buttonRef,
  isQuiet,
  isMain,
  isDisabled,
  onClick,
  children,
}: FirstRunButtonProps) {
  return (
    <button
      ref={buttonRef}
      type="button"
      data-first-run-main={isMain === true ? "" : undefined}
      disabled={isDisabled}
      onClick={onClick}
      className={`first-run-button airdust-no-drag ${isQuiet === true ? "is-quiet" : ""}`}
    >
      {children}
    </button>
  );
}
