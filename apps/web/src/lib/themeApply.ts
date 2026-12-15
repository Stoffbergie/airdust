import type { ThemeAppearance, ThemeState } from "@teamdust/contracts";

function resolveAppearance(mode: ThemeState["choice"]["appearance"]): ThemeAppearance {
  if (mode === "light" || mode === "dark") return mode;
  if (typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches) {
    return "dark";
  }
  return "light";
}

/** Applies the selected Teamdust theme tokens and appearance to the document root. */
export function applyThemeState(state: ThemeState): void {
  const root = document.documentElement;
  const resolved = resolveAppearance(state.choice.appearance);
  root.setAttribute("data-appearance", resolved);

  const selectedId = resolved === "dark" ? state.choice.dark : state.choice.light;
  const entry = state.themes.find((theme) => theme.id === selectedId);
  const palette =
    resolved === "dark"
      ? (entry?.file.variants?.dark ??
        (entry?.file.appearance === "dark" ? entry.file.colors : undefined))
      : (entry?.file.variants?.light ??
        (entry?.file.appearance === "light" ? entry.file.colors : undefined));

  const setOrClear = (prop: string, value: string | undefined) => {
    if (value) root.style.setProperty(prop, value);
    else root.style.removeProperty(prop);
  };

  setOrClear("--ground", palette?.canvas);
  setOrClear("--accent", palette?.accent);
  setOrClear("--fg", palette?.text);
  setOrClear("--muted", palette?.textMuted);
  if (palette?.canvas) {
    const mixTarget = resolved === "dark" ? "#ffffff" : "#000000";
    root.style.setProperty("--faint", `color-mix(in oklch, ${palette.canvas} 96%, ${mixTarget})`);
    root.style.setProperty("--soft", `color-mix(in oklch, ${palette.canvas} 92%, ${mixTarget})`);
    root.style.setProperty("--open", `color-mix(in oklch, ${palette.canvas} 90%, ${mixTarget})`);
    root.style.setProperty(
      "--composer",
      `color-mix(in oklch, ${palette.canvas} 97%, ${mixTarget})`,
    );
    root.style.setProperty("--popover", `color-mix(in oklch, ${palette.canvas} 95%, ${mixTarget})`);
  } else {
    root.style.removeProperty("--faint");
    root.style.removeProperty("--soft");
    root.style.removeProperty("--open");
    root.style.removeProperty("--composer");
    root.style.removeProperty("--popover");
  }
}
