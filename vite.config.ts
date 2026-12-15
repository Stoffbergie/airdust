import { defineConfig } from "vite-plus";

import { createOxlintConfig } from "./scripts/lint/oxlintConfig.ts";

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
    sortImports: {
      internalPattern: ["@teamdust/"],
      newlinesBetween: true,
    },
    sortTailwindcss: {
      stylesheet: "./apps/web/src/index.css",
      functions: ["cn"],
    },
    jsdoc: {},
  },
  lint: createOxlintConfig(GENERATED_AND_OUTPUT),
});
