import { type ReactElement, useState } from "react";

import { AGENT_GLYPHS, AGENT_ICON_COLORS, type AgentIcon } from "@airdust/contracts";

import { AgentTile } from "../../ui/icons/agent-tile.tsx";
import { PopPanel } from "../../ui/popups/pop-panel.tsx";
import { paintAgentIcon } from "./agentIconColors.ts";

/** Goes by what was chosen last while it is open, because saving a choice takes a moment. */
function IconChoices(props: {
  readonly initialIcon: AgentIcon | undefined;
  readonly onChange: (icon: AgentIcon | undefined) => void;
}) {
  const [icon, setIcon] = useState(props.initialIcon);
  const choose = (next: AgentIcon | undefined) => {
    setIcon(next);
    props.onChange(next);
  };
  const [firstColor, setFirstColor] = useState<AgentIcon["color"]>("blue");
  const color = icon?.color ?? firstColor;
  const glyph = icon !== undefined && "glyph" in icon ? icon.glyph : undefined;
  return (
    <>
      <div role="group" aria-label="Shape" className="grid grid-cols-7 gap-1">
        {AGENT_GLYPHS.map((one) => (
          <button
            key={one}
            type="button"
            title={one}
            aria-label={one}
            aria-pressed={one === glyph}
            onClick={() => choose({ glyph: one, color })}
            className="flex h-9 cursor-pointer items-center justify-center rounded-[9px] hover:bg-soft aria-pressed:bg-soft-strong"
          >
            <AgentTile icon={{ glyph: one, color }} size={28} />
          </button>
        ))}
      </div>
      <div
        role="group"
        aria-label="Color"
        className="mt-2.5 flex items-center gap-2 border-t border-hairline px-1 pt-3"
      >
        {AGENT_ICON_COLORS.map((one) => (
          <button
            key={one}
            type="button"
            title={one}
            aria-label={one}
            aria-pressed={one === color}
            onClick={() => {
              setFirstColor(one);
              if (icon !== undefined) choose({ ...icon, color: one });
            }}
            className="h-[22px] w-[22px] cursor-pointer rounded-full outline-offset-2 aria-pressed:outline-2 aria-pressed:outline-ink"
            style={{ background: paintAgentIcon(one).color }}
          />
        ))}
        {icon !== undefined && (
          <button
            type="button"
            onClick={() => choose(undefined)}
            className="ml-auto shrink-0 cursor-pointer text-[13px] font-medium whitespace-nowrap text-ink-muted hover:text-ink"
          >
            No icon
          </button>
        )}
      </div>
    </>
  );
}

/** Lets the person choose the shape and the color of an agent, or take its icon away. */
export function AgentIconPicker(props: {
  readonly name: string;
  readonly icon: AgentIcon | undefined;
  readonly trigger: ReactElement;
  readonly onChange: (icon: AgentIcon | undefined) => void;
}) {
  return (
    <PopPanel label={`Icon for ${props.name}`} className="w-[324px] p-3" trigger={props.trigger}>
      <IconChoices initialIcon={props.icon} onChange={props.onChange} />
    </PopPanel>
  );
}
