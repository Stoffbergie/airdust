import type { ComponentProps } from "react";

import iconShapes from "./icon-shapes.json" with { type: "json" };

type IconShapes = typeof iconShapes;

export type IconName = keyof IconShapes;

/** The icons that also have a filled drawing. */
export type FillableIconName = {
  [Name in IconName]: IconShapes[Name] extends { readonly filled: object } ? Name : never;
}[IconName];

interface IconDrawing {
  /** Lines to draw. */
  readonly lines?: string;
  /** Lines that were already turned into outlines, and solid parts. */
  readonly shapes?: string;
}

const SIZES_PX = { tiny: 12, small: 14, medium: 16, large: 18 } as const;

export type IconSize = keyof typeof SIZES_PX;

const LINE_PX = 1.2;
const GRID_UNITS = 24;
const DRAWN_LINE_UNITS = 1.5;
const FITTED_LINE_UNITS = 2;

/** How thick a line is on the grid, so that it is equally thick on the screen at every size. */
function measureLine(size: IconSize | "fit"): number {
  return size === "fit" ? FITTED_LINE_UNITS : (LINE_PX * GRID_UNITS) / SIZES_PX[size];
}

type IconProps = {
  /** "fit" is for a picture, such as a face or a tile, and takes the size of what it is in. */
  readonly size?: IconSize | "fit" | undefined;
  /** Says what the icon means where no text beside it does. */
  readonly label?: string | undefined;
  readonly className?: string | undefined;
} & (
  | { readonly name: IconName; readonly filled?: false | undefined }
  | {
      readonly name: FillableIconName;
      /** For what is selected or switched on. */
      readonly filled: boolean | undefined;
    }
) &
  Pick<ComponentProps<"svg">, "style">;

/**
 * Every icon of the window, by its name in `icon-shapes.json`. The sizes and the thickness of the
 * lines are only set here.
 */
export function Icon({
  name,
  size = "medium",
  filled = false,
  label,
  className,
  ...rest
}: IconProps) {
  const shape: IconDrawing & { readonly filled?: IconDrawing } = iconShapes[name];
  const { lines, shapes } = (filled ? shape.filled : undefined) ?? shape;
  const line = measureLine(size);
  const px = size === "fit" ? "100%" : SIZES_PX[size];
  return (
    <svg
      {...rest}
      width={px}
      height={px}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className === undefined ? "shrink-0" : `shrink-0 ${className}`}
      role={label === undefined ? undefined : "img"}
      aria-label={label}
      aria-hidden={label === undefined ? true : undefined}
    >
      {lines !== undefined && <path d={lines} strokeWidth={line} />}
      {shapes !== undefined && (
        <path
          d={shapes}
          fill="currentColor"
          fillRule="evenodd"
          strokeWidth={Math.max(0, line - DRAWN_LINE_UNITS)}
        />
      )}
    </svg>
  );
}
