import { AGENT_GLYPHS, AGENT_ICON_COLORS, type AgentIcon } from "@airdust/contracts";

const MAX_PATH_LENGTH = 1200;
/** What each command of an SVG path takes: numbers, and flags that can stand without a space. */
const PATH_ARGUMENTS: Readonly<Record<string, string>> = {
  m: "nn",
  l: "nn",
  t: "nn",
  h: "n",
  v: "n",
  c: "nnnnnn",
  s: "nnnn",
  q: "nnnn",
  a: "nnnffnn",
  z: "",
};
const COMMAND_RE = /[\s,]*([a-z])/iy;
const NUMBER_RE = /[\s,]*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)/iy;
const FLAG_RE = /[\s,]*([01])/y;

/** Takes a path apart from its start. */
function openPath(path: string) {
  let at = 0;
  const take = (pattern: RegExp): string | undefined => {
    pattern.lastIndex = at;
    const found = pattern.exec(path)?.[1];
    if (found !== undefined) at = pattern.lastIndex;
    return found;
  };
  const takeArguments = (kinds: string): ReadonlyArray<string> | undefined => {
    const values = Array.from(kinds, (kind) => take(kind === "f" ? FLAG_RE : NUMBER_RE));
    const numbers = values.map((value) => Number(value ?? Number.NaN));
    return numbers.every(Number.isFinite) ? numbers.map(String) : undefined;
  };
  const repeats = (kinds: string): boolean => {
    if (kinds === "") return false;
    NUMBER_RE.lastIndex = at;
    return NUMBER_RE.test(path);
  };
  return { take, takeArguments, repeats, isDone: () => path.slice(at).trim() === "" };
}

/**
 * Writes an SVG path in one way, so that the same drawing always reads the same. Nothing when it is
 * anything but whole commands and their numbers, or draws no line.
 */
function tidyPath(path: string): string | undefined {
  const reader = openPath(path);
  const parts: Array<string> = [];
  while (!reader.isDone()) {
    let command = reader.take(COMMAND_RE) ?? "";
    const kinds = PATH_ARGUMENTS[command.toLowerCase()];
    if (kinds === undefined || (parts.length === 0 && !/m/i.test(command))) return undefined;
    do {
      const values = reader.takeArguments(kinds);
      if (values === undefined) return undefined;
      parts.push(command, ...values);
      command = command.replace("m", "l").replace("M", "L");
    } while (reader.repeats(kinds));
  }
  return parts.some((part) => /^[lhvcsqta]$/i.test(part)) ? parts.join(" ") : undefined;
}

/**
 * Reads an icon from what anyone could have written: a name from the set, or else a drawing.
 * Nothing when it is neither.
 */
export function readAgentIcon(shape: unknown, color: unknown): AgentIcon | undefined {
  const knownColor = AGENT_ICON_COLORS.find((one) => one === color);
  if (knownColor === undefined || typeof shape !== "string") return undefined;
  const glyph = AGENT_GLYPHS.find((one) => one === shape);
  if (glyph !== undefined) return { glyph, color: knownColor };
  if (shape.length > MAX_PATH_LENGTH) return undefined;
  const path = tidyPath(shape);
  if (path === undefined || path.length > MAX_PATH_LENGTH) return undefined;
  return { path, color: knownColor };
}

/** What `readAgentIcon` made an icon from. */
export function readIconShape(icon: AgentIcon): string {
  return "glyph" in icon ? icon.glyph : icon.path;
}

/** Whether two icons look the same, for a drawing when it has the same commands and numbers. */
export function isSameIcon(one: AgentIcon, other: AgentIcon): boolean {
  return one.color === other.color && readIconShape(one) === readIconShape(other);
}
