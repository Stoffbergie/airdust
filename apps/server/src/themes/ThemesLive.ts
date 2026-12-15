// @effect-diagnostics nodeBuiltinImport:off globalJsonInEffect:off -- Persists theme choice JSON in the user data directory.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";

import {
  ThemeRefusedError,
  type SelectThemeInput,
  type SetThemeModeInput,
  type ThemeChoice,
  type ThemeEntry,
  type ThemeState,
} from "@teamdust/contracts";
import { BUILT_IN_THEMES, DEFAULT_THEME_ID } from "@teamdust/shared/builtInThemes";

import { ServerConfig } from "../config.ts";

const DEFAULT_CHOICE: ThemeChoice = {
  appearance: "system",
  light: DEFAULT_THEME_ID,
  dark: DEFAULT_THEME_ID,
};

export class Themes extends Context.Service<
  Themes,
  {
    readonly state: Effect.Effect<ThemeState>;
    readonly changes: Stream.Stream<ThemeState>;
    readonly select: (input: SelectThemeInput) => Effect.Effect<ThemeState, ThemeRefusedError>;
    readonly setAppearance: (
      input: SetThemeModeInput,
    ) => Effect.Effect<ThemeState, ThemeRefusedError>;
  }
>()("@teamdust/server/themes/ThemesLive/Themes") {}

function readChoice(filePath: string): ThemeChoice {
  try {
    if (!NodeFS.existsSync(filePath)) return DEFAULT_CHOICE;
    const raw = JSON.parse(NodeFS.readFileSync(filePath, "utf8")) as Partial<ThemeChoice>;
    const appearance =
      raw.appearance === "light" || raw.appearance === "dark" || raw.appearance === "system"
        ? raw.appearance
        : "system";
    const light =
      typeof raw.light === "string" && raw.light.length > 0 ? raw.light : DEFAULT_THEME_ID;
    const dark = typeof raw.dark === "string" && raw.dark.length > 0 ? raw.dark : DEFAULT_THEME_ID;
    return { appearance, light, dark };
  } catch {
    return DEFAULT_CHOICE;
  }
}

function writeChoice(filePath: string, choice: ThemeChoice): void {
  NodeFS.mkdirSync(NodePath.dirname(filePath), { recursive: true });
  NodeFS.writeFileSync(filePath, `${JSON.stringify(choice, null, 2)}\n`, "utf8");
}

export const layer = Layer.effect(
  Themes,
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const filePath = NodePath.join(config.dataDir, "theme-choice.json");
    const themes: ReadonlyArray<ThemeEntry> = BUILT_IN_THEMES.map((theme) => ({
      id: theme.id,
      source: "builtIn",
      file: theme.file,
    }));
    const choiceRef = yield* Ref.make(readChoice(filePath));
    const hub = yield* PubSub.unbounded<ThemeState>();

    const currentState = Ref.get(choiceRef).pipe(Effect.map((choice) => ({ choice, themes })));

    return Themes.of({
      state: currentState,
      changes: Stream.fromEffect(currentState).pipe(Stream.concat(Stream.fromPubSub(hub))),

      select: Effect.fn("Themes.select")(function* (input) {
        const found = themes.find((entry) => entry.id === input.themeId);
        if (found === undefined) {
          return yield* new ThemeRefusedError({
            themeId: input.themeId,
            reason: `Unknown theme: ${input.themeId}`,
          });
        }
        const nextChoice = yield* Ref.updateAndGet(choiceRef, (prev) => {
          if (input.appearance === "light") return { ...prev, light: found.id };
          if (input.appearance === "dark") return { ...prev, dark: found.id };
          return { ...prev, light: found.id, dark: found.id };
        });
        writeChoice(filePath, nextChoice);
        const nextState: ThemeState = { choice: nextChoice, themes };
        yield* PubSub.publish(hub, nextState);
        return nextState;
      }),

      setAppearance: Effect.fn("Themes.setAppearance")(function* (input) {
        const nextChoice = yield* Ref.updateAndGet(choiceRef, (prev) => ({
          ...prev,
          appearance: input.appearance,
        }));
        writeChoice(filePath, nextChoice);
        const nextState: ThemeState = { choice: nextChoice, themes };
        yield* PubSub.publish(hub, nextState);
        return nextState;
      }),
    });
  }),
);
