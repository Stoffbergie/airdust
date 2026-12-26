import type { Appearance, ThemeId } from "./workspaceTypes.ts";

/** The colours of the app and whether they are light, dark or follow the Mac. */
export interface Look {
  readonly theme: ThemeId;
  readonly appearance: Appearance;
}

export type ResolvedAppearance = Exclude<Appearance, "auto">;

const THEME_KEY = "airdust.theme";
const APPEARANCE_KEY = "airdust.appearance";
const DARK_QUERY = "(prefers-color-scheme: dark)";

const DEFAULT_LOOK: Look = { theme: "plain", appearance: "light" };

const EARLIER_THEMES: Readonly<Record<string, Look>> = {
  daylight: DEFAULT_LOOK,
  "warm-stone": DEFAULT_LOOK,
  "cold-carbon": { theme: "plain", appearance: "dark" },
  system: { theme: "plain", appearance: "auto" },
};

export const THEMES: ReadonlyArray<{ readonly id: ThemeId; readonly name: string }> = [
  { id: "plain", name: "Plain" },
  { id: "sky", name: "Clear sky" },
  { id: "garden", name: "Garden" },
  { id: "dusk", name: "Dusk" },
  { id: "deep", name: "Deep water" },
];

export const APPEARANCES: ReadonlyArray<{ readonly value: Appearance; readonly label: string }> = [
  { value: "auto", label: "Match my Mac" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

/** Reads the saved look. A theme of an earlier version becomes Plain and stays light or dark. */
export function readLook(): Look {
  try {
    const savedTheme = window.localStorage.getItem(THEME_KEY) ?? "";
    const savedAppearance = window.localStorage.getItem(APPEARANCE_KEY);
    const earlier = EARLIER_THEMES[savedTheme];
    if (earlier !== undefined) return earlier;
    return {
      theme: THEMES.find((theme) => theme.id === savedTheme)?.id ?? DEFAULT_LOOK.theme,
      appearance:
        APPEARANCES.find((option) => option.value === savedAppearance)?.value ??
        DEFAULT_LOOK.appearance,
    };
  } catch {
    return DEFAULT_LOOK;
  }
}

export function saveLook(look: Look): void {
  try {
    window.localStorage.setItem(THEME_KEY, look.theme);
    window.localStorage.setItem(APPEARANCE_KEY, look.appearance);
  } catch {
    void 0;
  }
}

export function subscribeMacAppearance(callback: () => void): () => void {
  const query = window.matchMedia(DARK_QUERY);
  query.addEventListener("change", callback);
  return () => query.removeEventListener("change", callback);
}

export function isMacDark(): boolean {
  return window.matchMedia(DARK_QUERY).matches;
}

export function resolveAppearance(appearance: Appearance, macIsDark: boolean): ResolvedAppearance {
  if (appearance !== "auto") return appearance;
  return macIsDark ? "dark" : "light";
}

/** Colours the whole page at once, without the fades that would leave some parts behind the rest. */
export function paintLook(theme: ThemeId, appearance: ResolvedAppearance): void {
  const root = document.documentElement;
  root.dataset["themeSwitching"] = "";
  root.dataset["theme"] = theme;
  root.dataset["appearance"] = appearance;
  root.getBoundingClientRect();
  delete root.dataset["themeSwitching"];
}
