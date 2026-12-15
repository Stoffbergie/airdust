import { defineConfig } from "vite-plus";

import { GENERATED_AND_OUTPUT } from "./scripts/lint/ignorePatterns.ts";
import { createOxlintConfig } from "./scripts/lint/oxlintConfig.ts";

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
      internalPattern: ["@airdust/"],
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
