import { Icon } from "../../ui/icons/icon.tsx";
import { SectionNavIcon } from "../../ui/icons/source-icons.tsx";
import type { SearchCommandIcon } from "./searchCommands.ts";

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
