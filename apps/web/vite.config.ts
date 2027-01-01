// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite-plus";

import { defaultDataDir } from "@airdust/shared/app/dataDir";

const daemonPort = process.env["AIRDUST_PORT"] ?? "4318";
const dataDir = defaultDataDir({
  platform: process.platform,
  homeDir: NodeOS.homedir(),
  override: process.env["AIRDUST_DATA_DIR"],
});

function readDaemonUiToken(): string {
  const fromEnv = process.env["AIRDUST_UI_TOKEN"];
  if (fromEnv !== undefined && fromEnv.length > 0) {
    return fromEnv;
  }
  try {
    return NodeFS.readFileSync(NodePath.join(dataDir, "ui.token"), "utf8").trim();
  } catch {
    return "";
  }
}

/** The page draws nothing until the app has set its colours, so a dark window never starts white. */
const holdFirstPaint = {
  name: "airdust-hold-first-paint",
  transformIndexHtml: {
    order: "post" as const,
    handler: (html: string) =>
      html.replace('<script type="module"', '<script type="module" blocking="render"'),
  },
};

export default defineConfig({
  plugins: [tailwindcss(), holdFirstPaint],
  server: {
    proxy: {
      "/api": {
        target: `http://127.0.0.1:${daemonPort}`,
        changeOrigin: true,
        configure: (proxy) => {
          proxy.on("proxyRes", (proxyRes, _req, res) => {
            proxyRes.on("close", () => res.end());
          });
          proxy.on("proxyReq", (proxyReq, req) => {
            proxyReq.removeHeader("x-airdust-confirm-token");
            const origin = req.headers["origin"];
            const host = req.headers["host"] ?? "";
            const fetchSite = req.headers["sec-fetch-site"];
            const exactSameOrigin =
              (origin !== undefined &&
                (origin === `http://${host}` || origin === `https://${host}`)) ||
              (origin === undefined && fetchSite === "same-origin");
            if (!exactSameOrigin) {
              return;
            }
            const token = readDaemonUiToken();
            if (token.length > 0) {
              proxyReq.setHeader("x-airdust-ui-token", token);
            }
          });
        },
      },
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
