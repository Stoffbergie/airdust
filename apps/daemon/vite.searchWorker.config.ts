// @effect-diagnostics nodeBuiltinImport:off
import * as NodePath from "node:path";

import { defineConfig } from "vite-plus";

export default defineConfig({
  ssr: {
    noExternal: true,
  },
  build: {
    target: "node26",
    outDir: "dist",
    emptyOutDir: false,
    ssr: NodePath.resolve(import.meta.dirname, "src/modules/search/searchLaneWorker.ts"),
    rollupOptions: {
      output: {
        entryFileNames: "searchLaneWorker.mjs",
      },
    },
  },
});
