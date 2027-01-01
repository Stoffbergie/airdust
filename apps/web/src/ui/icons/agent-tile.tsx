import type { AGENT_GLYPHS, AgentIcon } from "@airdust/contracts";

import { paintAgentIcon } from "../../modules/agents/agentIconColors.ts";
import { Icon, type IconName } from "./icon.tsx";

const GLYPHS: Record<(typeof AGENT_GLYPHS)[number], IconName> = {
  home: "home",
  plane: "plane",
  globe: "globe",
  briefcase: "briefcase",
  bank: "bank",
  card: "card",
  heart: "heart-pulse",
  cloud: "cloud",
  rocket: "rocket",
  book: "book",
  pen: "pen",
  terminal: "terminal",
  chart: "chart",
  receipt: "receipt",
  leaf: "leaf",
  hammer: "hammer",
  music: "file-audio",
  camera: "camera",
  school: "school",
  shield: "shield",
  mail: "mail",
};

function AgentGlyph({ icon }: { readonly icon: AgentIcon }) {
  if ("glyph" in icon) return <Icon name={GLYPHS[icon.glyph]} size="fit" />;
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-full overflow-hidden"
    >
      <path d={icon.path} />
    </svg>
  );
}

/** The icon of an agent on its own color. A drawing of its own stays inside and in one color. */
export function AgentTile({ icon, size }: { readonly icon: AgentIcon; readonly size: number }) {
  return (
    <span
      aria-hidden="true"
      className="inline-flex shrink-0 items-center justify-center overflow-hidden"
      style={{
        ...paintAgentIcon(icon.color),
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.27),
      }}
    >
      <span className="h-[56%] w-[56%]">
        <AgentGlyph icon={icon} />
      </span>
    </span>
  );
}
