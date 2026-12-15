import type { OxlintConfig } from "vite-plus/lint";

const LEGACY_MAX_DEPENDENCY_OVERRIDES: ReadonlyArray<{
  readonly file: string;
  readonly max: number;
}> = [
  { file: "apps/desktop/src/main.ts", max: 19 },
  { file: "apps/server/src/server.ts", max: 17 },
  { file: "apps/server/src/teams/LiveTeamsService.ts", max: 22 },
  { file: "apps/server/src/teams/calling/LiveCallService.ts", max: 16 },
  { file: "apps/server/src/ws.ts", max: 16 },
  { file: "apps/web/src/App.tsx", max: 33 },
  { file: "apps/web/src/components/ThreadPane.tsx", max: 20 },
];

/** Layer boundaries, test overrides, and per-file dependency ceilings for Oxlint. */
export const ARCHITECTURE_OVERRIDES: NonNullable<OxlintConfig["overrides"]> = [
  {
    files: ["packages/contracts/src/index.ts"],
    rules: { "oxc/no-barrel-file": "off" },
  },
  {
    files: [
      "apps/cli/src/**/*.ts",
      "apps/server/src/bin.ts",
      "scripts/**/*.ts",
      ".agents/**/*.{js,mjs,ts}",
    ],
    rules: { "eslint/no-console": "off" },
  },
  {
    files: ["**/*.test.ts", "**/*.test.tsx"],
    rules: {
      "eslint/no-console": "off",
      "import/max-dependencies": "off",
      "teamdust/no-double-type-assertion": "off",
      "vitest/no-focused-tests": "error",
      "vitest/no-identical-title": "error",
      "vitest/no-duplicate-hooks": "error",
      "vitest/valid-expect": "error",
    },
  },
  ...LEGACY_MAX_DEPENDENCY_OVERRIDES.map(
    ({ file, max }): NonNullable<OxlintConfig["overrides"]>[number] => ({
      files: [file],
      rules: {
        "import/max-dependencies": ["error", { max, ignoreTypeImports: true }],
      },
    }),
  ),
  {
    files: ["packages/contracts/src/**/*.ts"],
    rules: {
      "eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["node:*", "effect/Effect", "@teamdust/*"],
              message:
                "packages/contracts holds wire schemas and RPC definitions only; put runtime logic in packages/shared or apps/server.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["packages/shared/src/**/*.ts"],
    rules: {
      "eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["node:*"],
              message:
                "packages/shared must stay runtime-pure for both server and browser; keep Node APIs in apps/server.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["apps/web/src/**/*.ts", "apps/web/src/**/*.tsx"],
    rules: {
      "eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["node:*", "@teamdust/server", "**/server/**", "**/apps/server/**"],
              message:
                "apps/web is a dumb renderer; talk to apps/server through RPC contracts in @teamdust/contracts.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["apps/server/src/**/*.ts"],
    rules: {
      "eslint/no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "node:sqlite",
              message:
                "Keep app cache SQLite access inside apps/server/src/store/CacheDb.ts (only tokenStore.ts may read Teams 2 Cookies DB).",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["apps/server/src/store/**/*.ts", "apps/server/src/teams/tokenStore.ts"],
    rules: { "eslint/no-restricted-imports": "off" },
  },
];
