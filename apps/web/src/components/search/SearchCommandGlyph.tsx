import type { SearchCommandIcon } from "../../lib/search/searchCommands.ts";
import { Icon } from "../ui/icon.tsx";
import { SectionNavIcon } from "../ui/source-icons.tsx";

function Glyph({ icon }: { readonly icon: SearchCommandIcon }) {
  if (icon === "compose") return <Icon name="compose" />;
  if (icon === "settings") return <Icon name="settings" />;
  return <SectionNavIcon id={icon} />;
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
