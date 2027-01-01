import type { AgentIcon } from "@airdust/contracts";

const HUES: Record<AgentIcon["color"], number | undefined> = {
  blue: 262,
  teal: 215,
  green: 152,
  amber: 70,
  red: 18,
  pink: 345,
  violet: 292,
  gray: undefined,
};

/** The soft ground of an icon and the line on it, for both themes. */
export function paintAgentIcon(color: AgentIcon["color"]): { background: string; color: string } {
  const hue = HUES[color];
  const paint = (lightness: number, chroma: number) =>
    `oklch(${String(lightness)} ${String(hue === undefined ? 0 : chroma)} ${String(hue ?? 0)})`;
  return {
    background: `light-dark(${paint(0.91, 0.055)}, ${paint(0.34, 0.085)})`,
    color: `light-dark(${paint(0.42, 0.13)}, ${paint(0.91, 0.05)})`,
  };
}
