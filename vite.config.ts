import { defineConfig } from "vite-plus";

const GENERATED_AND_OUTPUT = [
  "dist",
  "dist-electron",
  "node_modules",
  "pnpm-lock.yaml",
  "*.tsbuildinfo",
  "**/routeTree.gen.ts",
  "apps/mcp-pipe/target/**",
  "apps/mcp-pipe/src/manifest.json",
  "release/**",
];

export default defineConfig({
  test: {
    isolate: false,
  },
  run: {
    cache: { scripts: false },
  },
  fmt: {
    ignorePatterns: [...GENERATED_AND_OUTPUT],
    sortPackageJson: {},
  },
  lint: {
    ignorePatterns: [...GENERATED_AND_OUTPUT],
    plugins: ["eslint", "oxc", "react", "unicorn", "typescript"],
    categories: {
      correctness: "warn",
      suspicious: "warn",
      perf: "warn",
    },
    rules: {
      "oxc/no-accumulating-spread": "error",
      "eslint/no-nested-ternary": "error",
      "typescript/no-explicit-any": "error",
      "eslint/no-inline-comments": "error",
      "eslint/no-control-regex": "off",
      "typescript/no-this-alias": "off",
      "unicorn/prefer-add-event-listener": "off",
      "unicorn/prefer-string-starts-ends-with": "off",
      "unicorn/prefer-set-has": "off",
      "unicorn/prefer-array-find": "off",
      "unicorn/no-new-array": "off",
      "unicorn/no-array-reverse": "off",
      "react/no-object-type-as-default-prop": "off",
      "react/jsx-no-constructed-context-values": "off",
      "react/memo-dependencies": "error",
      "react/purity": "error",
      "react/refs": "error",
      "react/exhaustive-effect-dependencies": "error",
      "react/set-state-in-effect": "error",
      "react/immutability": "error",
      "react/no-array-index-key": "error",
      "react/no-unstable-nested-components": "error",
      "react/static-components": "error",
      "react/capitalized-calls": "error",
      "typescript/no-extraneous-class": "error",
      "eslint/no-empty-pattern": "error",
      "eslint/no-new": "error",
      "unicorn/no-useless-spread": "error",
      "eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
      "eslint/no-unsafe-optional-chaining": "error",
      "eslint/no-unneeded-ternary": "error",
      "unicorn/no-useless-fallback-in-spread": "error",
      "unicorn/require-module-specifiers": "error",
      "unicorn/no-array-sort": "off",
      "unicorn/consistent-function-scoping": "off",
      "oxc/no-map-spread": "off",
      "react-in-jsx-scope": "off",
      "react-hooks/exhaustive-deps": "off",
      "eslint/no-shadow": "off",
      "eslint/no-await-in-loop": "off",
      "eslint/no-underscore-dangle": "off",
      "typescript/consistent-return": "off",
      "typescript/no-base-to-string": "off",
      "typescript/no-duplicate-type-constituents": "off",
      "typescript/no-floating-promises": "off",
      "typescript/no-implied-eval": "off",
      "typescript/no-meaningless-void-operator": "off",
      "typescript/no-redundant-type-constituents": "off",
      "typescript/no-unnecessary-boolean-literal-compare": "off",
      "typescript/no-unnecessary-type-conversion": "off",
      "typescript/no-unnecessary-type-arguments": "off",
      "typescript/no-unnecessary-type-assertion": "off",
      "typescript/no-unnecessary-type-parameters": "off",
      "typescript/no-unsafe-type-assertion": "off",
      "typescript/await-thenable": "off",
      "typescript/require-array-sort-compare": "off",
      "typescript/restrict-template-expressions": "off",
      "typescript/unbound-method": "off",
    },
    overrides: [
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
        rules: {
          "eslint/no-restricted-imports": "off",
        },
      },
    ],
  },
});
