// @effect-diagnostics nodeBuiltinImport:off
import * as NodePath from "node:path";

import { defineConfig } from "vite-plus";

const build = process.env["AIRDUST_BUILD"] ?? "";
if (build !== "" && !/^\d{1,6}\.[0-9a-f]{9}$/.test(build)) {
  throw new Error(`AIRDUST_BUILD must be like 57.c64b1eeb8, not ${build}`);
}

export default defineConfig({
  define: { AIRDUST_BUILD: JSON.stringify(build) },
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
