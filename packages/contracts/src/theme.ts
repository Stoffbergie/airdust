import * as Schema from "effect/Schema";

export const ThemeAppearance = Schema.Literals(["light", "dark"]);
export type ThemeAppearance = typeof ThemeAppearance.Type;

export const ThemeSeedColor = Schema.String.check(
  Schema.isPattern(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/),
);

const ThemeColors = Schema.Record(
  Schema.String.check(Schema.isPattern(/^[a-zA-Z][a-zA-Z0-9]{0,63}$/)),
  Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64)),
);

export const THEME_CSS_MAX_LENGTH = 100_000;

export const ThemeFile = Schema.Struct({
  version: Schema.optional(Schema.Literal(1)),
  name: Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(48)),
  appearance: ThemeAppearance,
  canvas: Schema.optional(ThemeSeedColor),
  accent: Schema.optional(ThemeSeedColor),
  colors: Schema.optional(ThemeColors),
  variants: Schema.optional(
    Schema.Struct({
      light: Schema.optional(ThemeColors),
      dark: Schema.optional(ThemeColors),
    }),
  ),
  css: Schema.optional(Schema.String.check(Schema.isMaxLength(THEME_CSS_MAX_LENGTH))),
});
export type ThemeFile = typeof ThemeFile.Type;

export const ThemeId = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,47}$/));
export type ThemeId = typeof ThemeId.Type;

export const ThemeMode = Schema.Literals(["system", "light", "dark"]);
export type ThemeMode = typeof ThemeMode.Type;

export const ThemeChoice = Schema.Struct({
  appearance: ThemeMode,
  light: ThemeId,
  dark: ThemeId,
});
export type ThemeChoice = typeof ThemeChoice.Type;

export const ThemeSource = Schema.Literals(["builtIn", "folder"]);
export type ThemeSource = typeof ThemeSource.Type;

export const ThemeEntry = Schema.Struct({
  id: ThemeId,
  source: ThemeSource,
  file: ThemeFile,
});
export type ThemeEntry = typeof ThemeEntry.Type;

export const ThemeState = Schema.Struct({
  choice: ThemeChoice,
  themes: Schema.Array(ThemeEntry),
});
export type ThemeState = typeof ThemeState.Type;

export const SelectThemeInput = Schema.Struct({
  themeId: Schema.String,
  appearance: Schema.optional(ThemeAppearance),
});
export type SelectThemeInput = typeof SelectThemeInput.Type;

export const SetThemeModeInput = Schema.Struct({
  appearance: ThemeMode,
});
export type SetThemeModeInput = typeof SetThemeModeInput.Type;

export class ThemeRefusedError extends Schema.TaggedError<ThemeRefusedError>()(
  "ThemeRefusedError",
  {
    themeId: Schema.optional(Schema.String),
    reason: Schema.String,
  },
) {
  override get message(): string {
    return this.reason;
  }
}
