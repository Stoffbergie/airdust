export interface WindowRectangle {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export function overlapArea(left: WindowRectangle, right: WindowRectangle): number {
  const width = Math.min(left.x + left.width, right.x + right.width) - Math.max(left.x, right.x);
  const height = Math.min(left.y + left.height, right.y + right.height) - Math.max(left.y, right.y);
  if (width <= 0 || height <= 0) return 0;
  return width * height;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum);
}

/**
 * Fits saved bounds into a display's work area: unchanged when they fit, otherwise shrunk to the
 * work area and moved inside it. Bounds from a display that is gone are centred on the new one.
 */
export function fitBounds(
  bounds: WindowRectangle,
  workArea: WindowRectangle,
  minimumSize: { readonly width: number; readonly height: number },
): WindowRectangle {
  const width = clamp(bounds.width, Math.min(minimumSize.width, workArea.width), workArea.width);
  const height = clamp(
    bounds.height,
    Math.min(minimumSize.height, workArea.height),
    workArea.height,
  );
  if (overlapArea(bounds, workArea) === 0) {
    return {
      x: Math.round(workArea.x + (workArea.width - width) / 2),
      y: Math.round(workArea.y + (workArea.height - height) / 2),
      width,
      height,
    };
  }
  return {
    x: clamp(bounds.x, workArea.x, workArea.x + workArea.width - width),
    y: clamp(bounds.y, workArea.y, workArea.y + workArea.height - height),
    width,
    height,
  };
}
