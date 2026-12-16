import { defineConfig } from "vite-plus";

const isMainProcessExternal = (id: string) =>
  id === "electron" || id.startsWith("electron/") || id === "original-fs";

export default defineConfig({
  pack: [
    {
      entry: ["src/main.ts"],
      format: "cjs",
      platform: "node",
      outDir: "dist-electron",
      outExtensions: () => ({ js: ".cjs" }),
      dts: false,
      minify: true,
      sourcemap: true,
      clean: true,
      outputOptions: { codeSplitting: false },
      deps: {
        alwaysBundle: (id: string) => !id.startsWith("node:") && !isMainProcessExternal(id),
        neverBundle: isMainProcessExternal,
        onlyBundle: false,
      },
    },
    {
      entry: ["src/preload.ts"],
      format: "cjs",
      platform: "node",
      outDir: "dist-electron",
      outExtensions: () => ({ js: ".cjs" }),
      dts: false,
      minify: true,
      sourcemap: true,
      clean: false,
      deps: {
        alwaysBundle: (id: string) => id.startsWith("@airdust/"),
        neverBundle: isMainProcessExternal,
        onlyBundle: false,
      },
    },
  ],
});
