import { Bot, Check } from "lucide-react";

import { copyForAgent, useAgentCopyNote } from "../lib/agentCopy.ts";
import type { MenuEntry } from "./ui/menu-entry.tsx";

/** Copies something for an assistant, and says in its place how that went. */
export function AgentCopyButton({
  id,
  className,
}: {
  readonly id: string;
  readonly className: string;
}) {
  const note = useAgentCopyNote(id);
  return (
    <button
      type="button"
      data-agent-copy={id}
      aria-label="Copy for agent"
      title="Copy for agent (⇧⌘C)"
      onClick={(event) => void copyForAgent(id, event.altKey ? "context" : undefined)}
      className={`${className} ${note === undefined ? "" : "!w-auto gap-1.5 px-2 text-[12.5px] font-medium whitespace-nowrap text-ink"}`}
    >
      {note === undefined && <Bot size={17} strokeWidth={1.6} aria-hidden="true" />}
      {note?.hasFailed === false && <Check size={15} strokeWidth={2} aria-hidden="true" />}
      <span role="status">{note?.label}</span>
    </button>
  );
}

/** Both ways to copy something for an assistant, for its menu. */
export function listAgentCopyEntries(id: string, iconSize = 15): ReadonlyArray<MenuEntry> {
  const icon = <Bot size={iconSize} strokeWidth={1.7} />;
  return [
    {
      type: "item",
      id: "copy-reference",
      label: "Copy reference",
      icon,
      onSelect: () => void copyForAgent(id, "reference"),
    },
    {
      type: "item",
      id: "copy-context",
      label: "Copy with full context",
      icon,
      onSelect: () => void copyForAgent(id, "context"),
    },
  ];
}
