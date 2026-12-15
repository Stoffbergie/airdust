// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

const REPO_ROOT = NodePath.resolve(import.meta.dirname, "..");
const WEB_SRC = NodePath.join(REPO_ROOT, "apps/web/src");
const INDEX_CSS = NodePath.join(WEB_SRC, "index.css");

function walkTsxFiles(dir: string): Array<string> {
  const files: Array<string> = [];
  if (!NodeFS.existsSync(dir)) return files;
  for (const entry of NodeFS.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist") continue;
    const full = NodePath.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkTsxFiles(full));
    } else if (entry.name.endsWith(".tsx") || entry.name.endsWith(".ts")) {
      files.push(full);
    }
  }
  return files.sort();
}

function rel(filePath: string): string {
  return NodePath.relative(REPO_ROOT, filePath).split(NodePath.sep).join("/");
}

function hexToRgb(hex: string): readonly [number, number, number] {
  const clean = hex.replace("#", "");
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((ch) => ch + ch)
          .join("")
      : clean;
  const num = Number.parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((channel) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

function contrastRatio(hexA: string, hexB: string): number {
  const lumA = relativeLuminance(hexA);
  const lumB = relativeLuminance(hexB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

function parseLightDarkTokens(
  css: string,
): Map<string, { readonly light: string; readonly dark: string }> {
  const tokens = new Map<string, { readonly light: string; readonly dark: string }>();
  const pattern =
    /(--[a-z0-9-]+):\s*light-dark\(\s*(#[0-9a-fA-F]{3,6})\s*,\s*(#[0-9a-fA-F]{3,6})\s*\)/g;
  for (const match of css.matchAll(pattern)) {
    const name = match[1];
    const light = match[2];
    const dark = match[3];
    if (name !== undefined && light !== undefined && dark !== undefined) {
      tokens.set(name, { light: light.toLowerCase(), dark: dark.toLowerCase() });
    }
  }
  return tokens;
}

describe("Teamdust design system invariants", () => {
  it("uses semantic tokens in UI components without raw colors or Tailwind palette classes", () => {
    const uiFiles = [
      NodePath.join(WEB_SRC, "App.tsx"),
      ...walkTsxFiles(NodePath.join(WEB_SRC, "components")),
    ];
    const rawColorLiteral = /#[0-9a-fA-F]{3,8}\b|\b(?:rgb|rgba|hsl|hsla|oklch)\(/;
    const rawTailwindColor =
      /\b(?:bg|text|border|ring|fill|stroke)-(?:(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(?:50|100|200|300|400|500|600|700|800|900|950)|white|black)\b/;

    const violations: Array<string> = [];
    for (const file of uiFiles) {
      const lines = NodeFS.readFileSync(file, "utf8").split("\n");
      for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index] ?? "";
        if (rawColorLiteral.test(line)) {
          violations.push(
            `${rel(file)}:${index + 1} raw color literal; use semantic tokens defined in apps/web/src/index.css`,
          );
        }
        if (rawTailwindColor.test(line)) {
          violations.push(
            `${rel(file)}:${index + 1} raw Tailwind palette class; use semantic tokens (bg-ground, bg-soft, text-fg, text-secondary, text-muted, text-amber, text-danger) from apps/web/src/index.css`,
          );
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("keeps Teamdust warm stone distinct from Maildust carbon and starfield", () => {
    const css = NodeFS.readFileSync(INDEX_CSS, "utf8");
    const tokens = parseLightDarkTokens(css);
    const ground = tokens.get("--ground");
    expect(ground, "apps/web/src/index.css must define --ground with light-dark()").toBeDefined();
    expect(ground?.dark).not.toBe("#0a0a0a");
    expect(ground?.light).not.toBe("#fcfcfc");
    expect(css).not.toContain("reader-texture");
    expect(NodeFS.existsSync(NodePath.join(REPO_ROOT, "apps/web/public/reader-texture.webp"))).toBe(
      false,
    );
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
  });

  it("maintains WCAG AA contrast (>= 4.5:1 text, >= 3.0:1 non-text icons/presence) across interactive surfaces", () => {
    const css = NodeFS.readFileSync(INDEX_CSS, "utf8");
    const tokens = parseLightDarkTokens(css);
    const surfaces = ["--ground", "--faint", "--open", "--soft", "--chip", "--popover-chosen"];
    const textTokens = [
      "--fg",
      "--fg-body",
      "--fg-read",
      "--icon",
      "--secondary",
      "--muted",
      "--danger",
    ];
    const graphicTokens = ["--amber", "--presence-available", "--presence-busy", "--presence-away"];
    const failures: Array<string> = [];

    for (const mode of ["light", "dark"] as const) {
      for (const surfaceName of surfaces) {
        const surfaceHex = tokens.get(surfaceName)?.[mode];
        expect(surfaceHex, `Missing ${surfaceName} in index.css`).toBeDefined();
        if (surfaceHex === undefined) continue;
        for (const textName of textTokens) {
          const textHex = tokens.get(textName)?.[mode];
          expect(textHex, `Missing ${textName} in index.css`).toBeDefined();
          if (textHex === undefined) continue;
          const ratio = contrastRatio(textHex, surfaceHex);
          if (ratio < 4.5) {
            failures.push(
              `${mode} ${textName} (${textHex}) on ${surfaceName} (${surfaceHex}) has contrast ${ratio.toFixed(2)}:1 (< 4.5:1 WCAG AA text)`,
            );
          }
        }
        for (const graphicName of graphicTokens) {
          const graphicHex = tokens.get(graphicName)?.[mode];
          expect(graphicHex, `Missing ${graphicName} in index.css`).toBeDefined();
          if (graphicHex === undefined) continue;
          const ratio = contrastRatio(graphicHex, surfaceHex);
          if (ratio < 3.0) {
            failures.push(
              `${mode} ${graphicName} (${graphicHex}) on ${surfaceName} (${surfaceHex}) has contrast ${ratio.toFixed(2)}:1 (< 3.0:1 WCAG AA non-text)`,
            );
          }
        }
      }
    }

    expect(failures).toEqual([]);
  });

  it("prints keyboard shortcuts only inside the Shortcuts reference modal", () => {
    const files = walkTsxFiles(WEB_SRC);
    const shortcutHintPattern = /<kbd\b|⌘|Cmd\+|Ctrl\+|Option\+/;
    const violations: Array<string> = [];

    for (const file of files) {
      const path = rel(file);
      const lines = NodeFS.readFileSync(file, "utf8").split("\n");
      let exemptStart = -1;
      let exemptEnd = -1;
      if (path === "apps/web/src/components/Modals.tsx") {
        exemptStart = lines.findIndex((line) => line.startsWith("const SHORTCUT_GROUPS"));
        const modalStart = lines.findIndex((line) =>
          line.startsWith("export function ShortcutsModal"),
        );
        expect(exemptStart, "SHORTCUT_GROUPS not found in Modals.tsx").toBeGreaterThanOrEqual(0);
        expect(modalStart, "ShortcutsModal not found in Modals.tsx").toBeGreaterThan(exemptStart);
        const nextExport = lines.findIndex(
          (line, idx) =>
            idx > modalStart &&
            (line.startsWith("export function ") || line.startsWith("interface ")),
        );
        exemptEnd = nextExport === -1 ? lines.length : nextExport;
      }

      for (let index = 0; index < lines.length; index += 1) {
        if (exemptStart !== -1 && index >= exemptStart && index < exemptEnd) continue;
        const line = lines[index] ?? "";
        if (shortcutHintPattern.test(line)) {
          violations.push(
            `${path}:${index + 1} prints a shortcut hint outside ShortcutsModal (keep all shortcuts in ShortcutsModal inside apps/web/src/components/Modals.tsx only)`,
          );
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("forbids thick accent bars, unauthorized shadows, and distracting animations", () => {
    const files = [
      NodePath.join(WEB_SRC, "App.tsx"),
      ...walkTsxFiles(NodePath.join(WEB_SRC, "components")),
    ];
    const mainPaneNoShadow = new Set([
      "apps/web/src/App.tsx",
      "apps/web/src/components/CalendarPane.tsx",
      "apps/web/src/components/ConversationList.tsx",
      "apps/web/src/components/ActivityPane.tsx",
      "apps/web/src/components/SearchPane.tsx",
      "apps/web/src/components/MessageRow.tsx",
    ]);

    const thickLeftBar = /\bborder-l-(?:[248]|\[[2-9]\d*px\])\b/;
    const unauthorizedShadow = /\b(?:shadow-(?:xs|sm|md|lg|xl|2xl|inner|\[)|drop-shadow-)/;
    const anyShadow = /\bshadow-(?:panel|popover)\b/;
    const bannedAnimation = /\banimate-(?:bounce|pulse|ping)\b/;
    const violations: Array<string> = [];

    for (const file of files) {
      const path = rel(file);
      const lines = NodeFS.readFileSync(file, "utf8").split("\n");
      for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index] ?? "";
        if (thickLeftBar.test(line)) {
          violations.push(
            `${path}:${index + 1} uses a thick left border; the thread line is strictly 1px (border-l border-hairline-strong)`,
          );
        }
        if (unauthorizedShadow.test(line)) {
          violations.push(
            `${path}:${index + 1} uses an unauthorized shadow; only shadow-panel and shadow-popover are permitted on floating surfaces`,
          );
        }
        if (mainPaneNoShadow.has(path) && anyShadow.test(line)) {
          violations.push(
            `${path}:${index + 1} adds a shadow inside a main pane; main panes stay flat without raised cards`,
          );
        }
        if (bannedAnimation.test(line)) {
          violations.push(
            `${path}:${index + 1} uses a disallowed attention animation (${line.trim()})`,
          );
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("keeps Lucide icon strokeWidth consistent at 2.2 and uses MARKER_ICON for 13px glyphs", () => {
    const files = walkTsxFiles(NodePath.join(WEB_SRC, "components"));
    const iconTagPattern = /<[A-Z][A-Za-z0-9]*Icon\b[^>]*strokeWidth=\{([^}]+)\}/g;
    const bareMarkerSizePattern = /<[A-Z][A-Za-z0-9]*Icon\b[^>]*size=\{13\}/g;
    const violations: Array<string> = [];

    for (const file of files) {
      const path = rel(file);
      const source = NodeFS.readFileSync(file, "utf8");
      for (const match of source.matchAll(iconTagPattern)) {
        const value = (match[1] ?? "").trim();
        if (value !== "2.2") {
          violations.push(
            `${path} uses strokeWidth={${value}} on a Lucide icon; use 2.2 or ICON/SMALL_ICON/MARKER_ICON from apps/web/src/components/ui/icons.tsx`,
          );
        }
      }
      for (const _match of source.matchAll(bareMarkerSizePattern)) {
        violations.push(
          `${path} hard-codes size={13} on a Lucide icon; spread {...MARKER_ICON} from apps/web/src/components/ui/icons.tsx`,
        );
      }
    }

    expect(violations).toEqual([]);
  });

  it("forbids native checkbox controls and scroll-container key remounts in UI components", () => {
    const files = [
      NodePath.join(WEB_SRC, "App.tsx"),
      ...walkTsxFiles(NodePath.join(WEB_SRC, "components")),
    ];
    const nativeCheckbox = /<input\b[^>]*type=["']checkbox["']/;
    const scrollKeyRemount =
      /<[a-zA-Z]+\b[^>]*\bkey=\{[^}]+\}[^>]*overflow-y-auto|<[a-zA-Z]+\b[^>]*overflow-y-auto[^>]*\bkey=\{[^}]+\}/;
    const violations: Array<string> = [];

    for (const file of files) {
      const path = rel(file);
      const source = NodeFS.readFileSync(file, "utf8");
      if (nativeCheckbox.test(source)) {
        violations.push(
          `${path} renders a native <input type="checkbox">; use flat toggle buttons with aria-pressed instead of browser checkbox chrome`,
        );
      }
      if (scrollKeyRemount.test(source)) {
        violations.push(
          `${path} puts a dynamic key on an overflow-y-auto container; keep scroll containers mounted so filter changes do not reset scroll state`,
        );
      }
    }

    expect(violations).toEqual([]);
  });
});
