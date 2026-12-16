// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import type * as NodeHttp from "node:http";
import * as NodePath from "node:path";

import { createServer, defineConfig, type Plugin, type ViteDevServer } from "vite-plus";

const SITE_ROOT = import.meta.dirname;

type SitePageFileName = "index.html" | "404.html";
type RenderedSitePages = Readonly<Record<SitePageFileName, string>>;

interface SsgModule {
  readonly renderSitePages: (cssText: string) => RenderedSitePages;
}

interface BundleAsset {
  readonly type: string;
  readonly fileName: string;
  source?: string | Uint8Array;
}

function toUtf8(source: string | Uint8Array): string {
  return typeof source === "string" ? source : Buffer.from(source).toString("utf8");
}

function minifyHtml(html: string): string {
  return html
    .replaceAll(/>\s+</g, "><")
    .replaceAll(/\s{2,}/g, " ")
    .trim();
}

async function renderAllPages(cssText: string): Promise<RenderedSitePages> {
  const ssrServer = await createServer({
    root: SITE_ROOT,
    configFile: false,
    logLevel: "error",
    appType: "custom",
    server: { middlewareMode: true, hmr: false },
  });
  try {
    const mod = (await ssrServer.ssrLoadModule("/src/entry-ssg.tsx")) as SsgModule;
    return mod.renderSitePages(cssText);
  } finally {
    await ssrServer.close();
  }
}

async function serveSsgDevRequest(
  server: ViteDevServer,
  req: NodeHttp.IncomingMessage,
  res: NodeHttp.ServerResponse,
  next: (err?: unknown) => void,
): Promise<void> {
  const urlPath = (req.url ?? "/").split("?")[0] ?? "/";
  if (urlPath !== "/" && urlPath !== "/index.html" && urlPath !== "/404.html") {
    next();
    return;
  }
  const cssRaw = NodeFS.readFileSync(NodePath.resolve(SITE_ROOT, "src/styles/site.css"), "utf8");
  const mod = (await server.ssrLoadModule("/src/entry-ssg.tsx")) as SsgModule;
  const pages = mod.renderSitePages(cssRaw);
  const targetName: SitePageFileName = urlPath === "/404.html" ? "404.html" : "index.html";
  const html = await server.transformIndexHtml(urlPath, pages[targetName]);
  res.statusCode = targetName === "404.html" ? 404 : 200;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.end(html);
}

function airdustSiteSsg(): Plugin {
  return {
    name: "airdust-site-ssg",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        void serveSsgDevRequest(server, req, res, next).catch(next);
      });
    },
    async generateBundle(_options, rawBundle) {
      const bundle = rawBundle as Record<string, BundleAsset>;
      let cssText = "";
      for (const [key, item] of Object.entries(bundle)) {
        if (item.type === "asset" && item.fileName.endsWith(".css") && item.source !== undefined) {
          cssText += toUtf8(item.source).trim();
          delete bundle[key];
        } else if (item.type === "chunk") {
          delete bundle[key];
        }
      }

      const pages = await renderAllPages(cssText);
      for (const [fileName, html] of Object.entries(pages)) {
        this.emitFile({
          type: "asset",
          fileName,
          source: minifyHtml(html),
        });
      }
    },
  };
}

export default defineConfig({
  plugins: [airdustSiteSsg()],
  build: {
    assetsInlineLimit: 0,
    modulePreload: false,
    cssMinify: "lightningcss",
    rollupOptions: {
      input: {
        styles: NodePath.resolve(SITE_ROOT, "src/styles/site.css"),
      },
    },
  },
});
