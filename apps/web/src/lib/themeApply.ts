import type { ThemeAppearance, ThemeState } from "@teamdust/contracts";

function resolveAppearance(mode: ThemeState["choice"]["appearance"]): ThemeAppearance {
  if (mode === "light" || mode === "dark") return mode;
  if (typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches) {
    return "dark";
  }
  return "light";
}

const DERIVED_PROPS = [
  "--ground",
  "--fg",
  "--fg-read",
  "--fg-body",
  "--icon",
  "--secondary",
  "--muted",
  "--faint",
  "--soft",
  "--open",
  "--chip",
  "--send",
  "--hairline",
  "--hairline-strong",
  "--field",
  "--panel",
  "--panel-border",
  "--panel-divider",
  "--popover",
  "--popover-border",
  "--popover-chosen",
] as const;

const LIGHT_RAISED = { field: 30, panel: 30, popover: 30 } as const;

/** Applies the selected Teamdust theme tokens and appearance to the document root. */
export function applyThemeState(state: ThemeState): void {
  const root = document.documentElement;
  const resolved = resolveAppearance(state.choice.appearance);
  const selectedId = resolved === "dark" ? state.choice.dark : state.choice.light;
  root.setAttribute("data-appearance", resolved);
  root.setAttribute("data-theme", selectedId);

  const entry = state.themes.find((theme) => theme.id === selectedId);
  let palette: Readonly<Record<string, string | undefined>> | undefined;
  if (resolved === "dark") {
    palette =
      entry?.file.variants?.dark ??
      (entry?.file.appearance === "dark" ? entry.file.colors : undefined);
  } else {
    palette =
      entry?.file.variants?.light ??
      (entry?.file.appearance === "light" ? entry.file.colors : undefined);
  }

  if (!palette?.canvas) {
    for (const prop of DERIVED_PROPS) root.style.removeProperty(prop);
    return;
  }

  const canvas = palette.canvas;
  const ink = palette.text ?? (resolved === "dark" ? "#f5f3f0" : "#1c1917");
  const muted = palette.textMuted ?? (resolved === "dark" ? "#8f8981" : "#655f59");
  const lift = resolved === "dark" ? "#ffffff" : "#000000";

  root.style.setProperty("--ground", canvas);
  root.style.setProperty("--fg", ink);
  root.style.setProperty("--fg-body", `color-mix(in oklch, ${ink} 88%, ${canvas})`);
  root.style.setProperty("--fg-read", `color-mix(in oklch, ${ink} 76%, ${canvas})`);
  root.style.setProperty("--icon", `color-mix(in oklch, ${ink} 68%, ${canvas})`);
  root.style.setProperty("--secondary", `color-mix(in oklch, ${muted} 92%, ${ink})`);
  root.style.setProperty("--muted", muted);

  root.style.setProperty("--faint", `color-mix(in oklch, ${canvas} 96%, ${lift})`);
  root.style.setProperty("--open", `color-mix(in oklch, ${canvas} 93%, ${lift})`);
  root.style.setProperty("--soft", `color-mix(in oklch, ${canvas} 92%, ${lift})`);
  root.style.setProperty("--chip", `color-mix(in oklch, ${canvas} 89%, ${lift})`);
  root.style.setProperty("--send", `color-mix(in oklch, ${canvas} 86%, ${lift})`);
  root.style.setProperty("--hairline", `color-mix(in oklch, ${canvas} 92%, ${lift})`);
  root.style.setProperty("--hairline-strong", `color-mix(in oklch, ${canvas} 84%, ${lift})`);
  const raisedShare = resolved === "dark" ? { field: 97, panel: 96, popover: 95 } : LIGHT_RAISED;
  root.style.setProperty(
    "--field",
    `color-mix(in oklch, ${canvas} ${raisedShare.field}%, #ffffff)`,
  );
  root.style.setProperty(
    "--panel",
    `color-mix(in oklch, ${canvas} ${raisedShare.panel}%, #ffffff)`,
  );
  root.style.setProperty("--panel-border", `color-mix(in oklch, ${canvas} 84%, ${lift})`);
  root.style.setProperty("--panel-divider", `color-mix(in oklch, ${canvas} 90%, ${lift})`);
  root.style.setProperty(
    "--popover",
    `color-mix(in oklch, ${canvas} ${raisedShare.popover}%, #ffffff)`,
  );
  root.style.setProperty("--popover-border", `color-mix(in oklch, ${canvas} 83%, ${lift})`);
  root.style.setProperty("--popover-chosen", `color-mix(in oklch, ${canvas} 90%, ${lift})`);
}
