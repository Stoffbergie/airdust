import { Bold, Italic, List, type LucideIcon, Underline } from "lucide-react";
import { type RefObject, useState } from "react";

import { useActiveFormats } from "../lib/useActiveFormats.ts";
import { useHasSelectedText } from "../lib/useHasSelectedText.ts";
import { type TextFormat, toggleFormat } from "../lib/writtenEditing.ts";
import { ComposerLinkTool } from "./ComposerLinkTool.tsx";
import { ComposerTool } from "./ComposerTool.tsx";

const FORMAT_TOOLS: ReadonlyArray<{
  readonly format: TextFormat;
  readonly label: string;
  readonly icon: LucideIcon;
  readonly shortcut?: string;
}> = [
  { format: "bold", label: "Bold", icon: Bold, shortcut: "⌘B" },
  { format: "italic", label: "Italic", icon: Italic, shortcut: "⌘I" },
  { format: "underline", label: "Underline", icon: Underline, shortcut: "⌘U" },
  { format: "list", label: "List", icon: List },
];

/**
 * Formatting for the selected text. It stays while a link is written, until the keyboard is back in
 * the text.
 */
export function ComposerFormatTools({
  boxRef,
}: {
  readonly boxRef: RefObject<HTMLElement | null>;
}) {
  const active = useActiveFormats(boxRef);
  const hasSelectedText = useHasSelectedText(boxRef);
  const [isWritingLink, setIsWritingLink] = useState(false);
  if (!hasSelectedText && !isWritingLink) return null;
  return (
    <div className="flex items-center gap-0.5 transition-opacity duration-150 starting:opacity-0">
      {FORMAT_TOOLS.map(({ format, label, icon, shortcut }) => (
        <ComposerTool
          key={format}
          label={label}
          shortcut={shortcut}
          icon={icon}
          isActive={active[format]}
          aria-pressed={active[format]}
          onClick={() => toggleFormat(boxRef.current, format)}
        />
      ))}
      <ComposerLinkTool boxRef={boxRef} onWritingChange={setIsWritingLink} />
    </div>
  );
}
