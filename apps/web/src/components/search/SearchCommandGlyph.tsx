import { Settings, SquarePen } from "lucide-react";

import type { SearchCommandIcon } from "../../lib/search/searchCommands.ts";
import { SectionNavIcon } from "../ui/source-icons.tsx";

const GLYPH_SIZE = 17;
const GLYPH_STROKE = 1.8;

function Glyph({ icon }: { readonly icon: SearchCommandIcon }) {
  if (icon === "compose") return <SquarePen size={GLYPH_SIZE} strokeWidth={GLYPH_STROKE} />;
  if (icon === "settings") return <Settings size={GLYPH_SIZE} strokeWidth={GLYPH_STROKE} />;
  return <SectionNavIcon id={icon} size={GLYPH_SIZE} strokeWidth={GLYPH_STROKE} />;
}

/** The sign before something the search field starts. */
export function SearchCommandGlyph({ icon }: { readonly icon: SearchCommandIcon }) {
  return (
    <span
      aria-hidden="true"
      className="inline-flex h-6 w-6 shrink-0 items-center justify-center text-ink-muted"
    >
      <Glyph icon={icon} />
    </span>
  );
}
