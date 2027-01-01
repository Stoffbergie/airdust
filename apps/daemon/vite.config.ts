// @effect-diagnostics nodeBuiltinImport:off
import * as NodePath from "node:path";

import { defineConfig } from "vite-plus";

export default defineConfig({
  define: { AIRDUST_BUILD: JSON.stringify(process.env["AIRDUST_BUILD"] ?? "") },
  ssr: {
    noExternal: true,
  },
  build: {
    target: "node26",
    outDir: "dist",
    emptyOutDir: true,
    ssr: NodePath.resolve(import.meta.dirname, "src/bin.ts"),
    rollupOptions: {
      output: {
        entryFileNames: "bin.mjs",
      },
    },
  },
});
