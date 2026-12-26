import type { ReactNode } from "react";

interface SkyButtonProps {
  readonly isQuiet?: boolean;
  readonly isMain?: boolean;
  readonly isDisabled?: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}

/** A button on the sky of the welcome. The main one of a step has the focus, so Enter goes on. */
export function SkyButton({ isQuiet, isMain, isDisabled, onClick, children }: SkyButtonProps) {
  return (
    <button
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
