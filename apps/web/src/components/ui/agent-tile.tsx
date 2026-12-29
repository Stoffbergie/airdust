import {
  BookOpen,
  Briefcase,
  Camera,
  ChartLine,
  Cloud,
  CreditCard,
  Globe,
  GraduationCap,
  Hammer,
  HeartPulse,
  House,
  Landmark,
  Leaf,
  type LucideIcon,
  Mail,
  Music,
  PenLine,
  Plane,
  Receipt,
  Rocket,
  Shield,
  SquareTerminal,
} from "lucide-react";

import type { AGENT_GLYPHS, AgentIcon } from "@airdust/contracts";

import { paintAgentIcon } from "../../lib/agentIconColors.ts";

const GLYPHS: Record<(typeof AGENT_GLYPHS)[number], LucideIcon> = {
  home: House,
  plane: Plane,
  globe: Globe,
  briefcase: Briefcase,
  bank: Landmark,
  card: CreditCard,
  heart: HeartPulse,
  cloud: Cloud,
  rocket: Rocket,
  book: BookOpen,
  pen: PenLine,
  terminal: SquareTerminal,
  chart: ChartLine,
  receipt: Receipt,
  leaf: Leaf,
  hammer: Hammer,
  music: Music,
  camera: Camera,
  school: GraduationCap,
  shield: Shield,
  mail: Mail,
};

function AgentGlyph({ icon, size }: { readonly icon: AgentIcon; readonly size: number }) {
  if ("glyph" in icon) {
    const Glyph = GLYPHS[icon.glyph];
    return <Glyph size={size} strokeWidth={2} />;
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="overflow-hidden"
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
      <AgentGlyph icon={icon} size={Math.round(size * 0.56)} />
    </span>
  );
}
