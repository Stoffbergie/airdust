// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import type * as NodeHttp from "node:http";
import * as NodePath from "node:path";

import { createServer, defineConfig, type Plugin, type ViteDevServer } from "vite-plus";

const SITE_ROOT = import.meta.dirname;
const PUBLIC_DIR = NodePath.resolve(SITE_ROOT, "public");
const STATIC_ASSETS_DIR = NodePath.resolve(SITE_ROOT, "assets");
const HEADERS_TEMPLATE_PATH = NodePath.join(STATIC_ASSETS_DIR, "_headers");
const ASSET_URL_PATTERN =
  /(?:["'(\s,<]|airdust\.stoff\.dev)(\/(?:assets|images|fonts)\/[^"'()\s,>;*]+)/g;
const ASSET_MIME_TYPES: Readonly<Record<string, string>> = {
  ".avif": "image/avif",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};

const CLIENT_SCRIPT = "/src/client/main.ts";
const CLIENT_CHUNK = "client";

type SitePageFileName = "index.html" | "404.html";
type SitePageStyles = Readonly<Record<SitePageFileName, string>>;
type RenderedSitePages = Readonly<Record<SitePageFileName, string>>;

interface SsgModule {
  readonly renderSitePages: (styles: SitePageStyles) => RenderedSitePages;
}

interface BundleAsset {
  readonly type: string;
  readonly fileName: string;
  readonly name?: string | undefined;
  readonly names?: ReadonlyArray<string>;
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

function rewriteAssetUrls(content: string, urlMap: ReadonlyMap<string, string>): string {
  return content.replaceAll(ASSET_URL_PATTERN, (fullMatch, assetPath: string) => {
    const replacement = urlMap.get(assetPath);
    if (replacement === undefined) {
      return fullMatch;
    }
    return fullMatch.slice(0, fullMatch.length - assetPath.length) + replacement;
  });
}

function assertRenderedAssetsExist(
  fileName: string,
  content: string,
  emittedFiles: ReadonlySet<string>,
): void {
  const missing = new Set<string>();
  for (const match of content.matchAll(ASSET_URL_PATTERN)) {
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

async function renderAllPages(styles: SitePageStyles): Promise<RenderedSitePages> {
  const ssrServer = await createServer({
    root: SITE_ROOT,
    configFile: false,
    logLevel: "error",
    appType: "custom",
    server: { middlewareMode: true, hmr: false },
  });
  try {
    const mod = (await ssrServer.ssrLoadModule("/src/entry-ssg.tsx")) as SsgModule;
    return mod.renderSitePages(styles);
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
  const styles: SitePageStyles = {
    "index.html": '@import "/src/styles/site.css";',
    "404.html": '@import "/src/styles/notFound.css";',
  };
  const mod = (await server.ssrLoadModule("/src/entry-ssg.tsx")) as SsgModule;
  const pages = mod.renderSitePages(styles);
  const targetName: SitePageFileName = urlPath === "/404.html" ? "404.html" : "index.html";
  const html = await server.transformIndexHtml(urlPath, pages[targetName]);
  res.statusCode = targetName === "404.html" ? 404 : 200;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.end(html);
}

function collectCompiledStyles(bundle: Record<string, BundleAsset>): SitePageStyles {
  let siteCss = "";
  let notFoundCss = "";
  for (const [key, item] of Object.entries(bundle)) {
    if (item.type === "asset" && item.fileName.endsWith(".css") && item.source !== undefined) {
      const css = toUtf8(item.source).trim();
      if (item.names?.includes("notFound.css")) {
        notFoundCss += css;
      } else {
        siteCss += css;
      }
      delete bundle[key];
    } else if (item.type === "chunk" && item.name !== CLIENT_CHUNK) {
      delete bundle[key];
    }
  }
  if (siteCss.length === 0 || notFoundCss.length === 0) {
    throw new Error("Missing compiled CSS output for site.css or notFound.css");
  }
  return { "index.html": siteCss, "404.html": notFoundCss };
}

function findClientScript(bundle: Record<string, BundleAsset>): string {
  const script = Object.values(bundle).find(
    (item) => item.type === "chunk" && item.name === CLIENT_CHUNK,
  );
  if (script === undefined) {
    throw new Error("Missing the built page script");
  }
  return script.fileName;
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
      const styles = collectCompiledStyles(rawBundle);
      const clientScript = findClientScript(rawBundle);
      const hashedAssets = collectHashedAssets();
      const emittedFiles = new Set([clientScript]);
      const urlMap = new Map<string, string>();
      for (const asset of hashedAssets) {
        emittedFiles.add(asset.emittedFileName);
        urlMap.set(asset.logicalPath, `/${asset.emittedFileName}`);
        this.emitFile({
          type: "asset",
          fileName: asset.emittedFileName,
          source: asset.bytes,
        });
      }

      const pages = await renderAllPages(styles);
      for (const [fileName, html] of Object.entries(pages)) {
        const rewritten = rewriteAssetUrls(html, urlMap).replace(CLIENT_SCRIPT, `/${clientScript}`);
        assertRenderedAssetsExist(fileName, rewritten, emittedFiles);
        this.emitFile({
          type: "asset",
          fileName,
          source: rewritten,
        });
      }

      const headersRaw = NodeFS.readFileSync(HEADERS_TEMPLATE_PATH, "utf8");
      const rewrittenHeaders = rewriteAssetUrls(headersRaw, urlMap);
      assertRenderedAssetsExist("_headers", rewrittenHeaders, emittedFiles);
      this.emitFile({
        type: "asset",
        fileName: "_headers",
        source: rewrittenHeaders,
      });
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
        notFound: NodePath.resolve(SITE_ROOT, "src/styles/notFound.css"),
        [CLIENT_CHUNK]: NodePath.join(SITE_ROOT, CLIENT_SCRIPT),
      },
    },
  },
});
