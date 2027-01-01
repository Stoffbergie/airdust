import type { Appearance, ThemeId } from "../../workspace/workspaceTypes.ts";

/** The colours of the app and whether they are light, dark or follow the Mac. */
export interface Look {
  readonly theme: ThemeId;
  readonly appearance: Appearance;
  readonly inboxLines: InboxLines;
}

/** Whether something in the inbox takes two lines, or one line in a wider list. */
export type InboxLines = "two" | "one";

export type ResolvedAppearance = Exclude<Appearance, "auto">;

const THEME_KEY = "airdust.theme";
const APPEARANCE_KEY = "airdust.appearance";
const INBOX_LINES_KEY = "airdust.inbox-lines";
const DARK_QUERY = "(prefers-color-scheme: dark)";

type Colours = Omit<Look, "inboxLines">;

const DEFAULT_COLOURS: Colours = { theme: "plain", appearance: "light" };

const EARLIER_THEMES: Readonly<Record<string, Colours>> = {
  daylight: DEFAULT_COLOURS,
  "warm-stone": DEFAULT_COLOURS,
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

export const INBOX_LINES: ReadonlyArray<{ readonly value: InboxLines; readonly label: string }> = [
  { value: "two", label: "Two lines" },
  { value: "one", label: "One line" },
];

/** Reads the saved look. A theme of an earlier version becomes Plain and stays light or dark. */
export function readLook(): Look {
  try {
    const inboxLines = window.localStorage.getItem(INBOX_LINES_KEY) === "one" ? "one" : "two";
    const savedTheme = window.localStorage.getItem(THEME_KEY) ?? "";
    const savedAppearance = window.localStorage.getItem(APPEARANCE_KEY);
    const earlier = EARLIER_THEMES[savedTheme];
    if (earlier !== undefined) return { ...earlier, inboxLines };
    return {
      inboxLines,
      theme: THEMES.find((theme) => theme.id === savedTheme)?.id ?? DEFAULT_COLOURS.theme,
      appearance:
        APPEARANCES.find((option) => option.value === savedAppearance)?.value ??
        DEFAULT_COLOURS.appearance,
    };
  } catch {
    return { ...DEFAULT_COLOURS, inboxLines: "two" };
  }
}

export function saveLook(look: Look): void {
  try {
    window.localStorage.setItem(THEME_KEY, look.theme);
    window.localStorage.setItem(APPEARANCE_KEY, look.appearance);
    window.localStorage.setItem(INBOX_LINES_KEY, look.inboxLines);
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
