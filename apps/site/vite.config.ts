// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import type * as NodeHttp from "node:http";
import * as NodePath from "node:path";

import { createServer, defineConfig, type Plugin, type ViteDevServer } from "vite-plus";

const SITE_ROOT = import.meta.dirname;
const PUBLIC_DIR = NodePath.resolve(SITE_ROOT, "public");
const STATIC_ASSETS_DIR = NodePath.resolve(SITE_ROOT, "assets");
const ASSET_URL_PATTERN =
  /(?:["'(\s,]|airdust\.stoff\.dev)(\/(?:assets|images|fonts)\/[^"'()\s,]+)/g;
const ASSET_MIME_TYPES: Readonly<Record<string, string>> = {
  ".avif": "image/avif",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};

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

interface HashedStaticAsset {
  readonly logicalPath: string;
  readonly emittedFileName: string;
  readonly bytes: Buffer;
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

function collectHashedAssets(): ReadonlyArray<HashedStaticAsset> {
  const results: Array<HashedStaticAsset> = [];
  for (const folder of ["fonts", "images"] as const) {
    const dir = NodePath.join(STATIC_ASSETS_DIR, folder);
    for (const entry of NodeFS.readdirSync(dir)) {
      const fullPath = NodePath.join(dir, entry);
      const bytes = NodeFS.readFileSync(fullPath);
      const hash = NodeCrypto.createHash("sha256").update(bytes).digest("hex").slice(0, 8);
      const parsed = NodePath.parse(entry);
      results.push({
        logicalPath: `/${folder}/${entry}`,
        emittedFileName: `assets/${parsed.name}-${hash}${parsed.ext}`,
        bytes,
      });
    }
  }
  return results;
}

function rewriteAssetUrls(html: string, assets: ReadonlyArray<HashedStaticAsset>): string {
  let out = html;
  for (const asset of assets) {
    out = out.replaceAll(asset.logicalPath, `/${asset.emittedFileName}`);
  }
  return out;
}

function assertRenderedAssetsExist(
  fileName: string,
  html: string,
  emittedFiles: ReadonlySet<string>,
): void {
  const missing = new Set<string>();
  for (const match of html.matchAll(ASSET_URL_PATTERN)) {
    const assetPath = match[1];
    if (assetPath === undefined) {
      continue;
    }
    const relPath = assetPath.slice(1);
    if (!emittedFiles.has(relPath) && !NodeFS.existsSync(NodePath.join(PUBLIC_DIR, relPath))) {
      missing.add(assetPath);
    }
  }
  if (missing.size > 0) {
    throw new Error(`${fileName} references missing site assets: ${[...missing].join(", ")}`);
  }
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

function tryServeDevAsset(urlPath: string, res: NodeHttp.ServerResponse): boolean {
  if (!urlPath.startsWith("/images/") && !urlPath.startsWith("/fonts/")) {
    return false;
  }
  const relPath = urlPath.slice(1);
  const fullPath = NodePath.resolve(STATIC_ASSETS_DIR, relPath);
  if (!fullPath.startsWith(`${STATIC_ASSETS_DIR}${NodePath.sep}`) || !NodeFS.existsSync(fullPath)) {
    return false;
  }
  const ext = NodePath.extname(fullPath).toLowerCase();
  res.statusCode = 200;
  res.setHeader("Content-Type", ASSET_MIME_TYPES[ext] ?? "application/octet-stream");
  res.end(NodeFS.readFileSync(fullPath));
  return true;
}

async function serveSsgDevRequest(
  server: ViteDevServer,
  req: NodeHttp.IncomingMessage,
  res: NodeHttp.ServerResponse,
  next: (err?: unknown) => void,
): Promise<void> {
  const urlPath = (req.url ?? "/").split("?")[0] ?? "/";
  if (tryServeDevAsset(urlPath, res)) {
    return;
  }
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

      const hashedAssets = collectHashedAssets();
      const emittedFiles = new Set<string>();
      for (const asset of hashedAssets) {
        emittedFiles.add(asset.emittedFileName);
        this.emitFile({
          type: "asset",
          fileName: asset.emittedFileName,
          source: asset.bytes,
        });
      }

      const pages = await renderAllPages(cssText);
      for (const [fileName, html] of Object.entries(pages)) {
        const rewritten = minifyHtml(rewriteAssetUrls(html, hashedAssets));
        assertRenderedAssetsExist(fileName, rewritten, emittedFiles);
        this.emitFile({
          type: "asset",
          fileName,
          source: rewritten,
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
