import type { ReactNode } from "react";

interface LineIconProps {
  readonly size?: number;
  readonly weight?: number;
  readonly children: ReactNode;
}

export function LineIcon({ size = 22, weight = 2, children }: LineIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={weight}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}
