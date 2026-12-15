// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { Parser } from "htmlparser2";
import { defineConfig, type Plugin } from "vite-plus";

const HEADERS_TEMPLATE_PATH = NodePath.resolve(import.meta.dirname, "_headers");
const CSP_SCRIPT_SRC_TOKEN = "%%CSP_SCRIPT_SRC%%";

interface TextReplacement {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

interface BundleAsset {
  readonly type: string;
  readonly fileName: string;
  source?: string | Uint8Array;
  readonly code?: string;
}

function sha256Hash(source: string): string {
  const digest = NodeCrypto.createHash("sha256").update(source, "utf8").digest("base64");
  return `'sha256-${digest}'`;
}

function toUtf8(source: string | Uint8Array): string {
  return typeof source === "string" ? source : Buffer.from(source).toString("utf8");
}

function applyReplacements(source: string, replacements: ReadonlyArray<TextReplacement>): string {
  const ordered = [...replacements].sort((a, b) => b.start - a.start);
  let output = source;
  for (const item of ordered) {
    output = output.slice(0, item.start) + item.text + output.slice(item.end);
  }
  return output;
}

function collectInlineScriptHashes(html: string): ReadonlyArray<string> {
  const hashes: Array<string> = [];
  let inInlineScript = false;
  let scriptBuffer = "";

  const parser = new Parser({
    onopentag(name, attribs) {
      if (name !== "script") return;
      const type = (attribs["type"] ?? "").toLowerCase();
      if (type === "application/ld+json" || "src" in attribs) return;
      inInlineScript = true;
      scriptBuffer = "";
    },
    ontext(text) {
      if (inInlineScript) scriptBuffer += text;
    },
    onclosetag(name) {
      if (name === "script" && inInlineScript) {
        hashes.push(sha256Hash(scriptBuffer));
        inInlineScript = false;
        scriptBuffer = "";
      }
    },
  });

  parser.write(html);
  parser.end();
  return hashes;
}

function inlineHtmlEntry(
  sourceHtml: string,
  bundle: Record<string, BundleAsset>,
  inlinedFiles: Set<string>,
): string {
  const replacements: Array<TextReplacement> = [];
  let pendingScript: { readonly start: number; readonly fileName: string } | null = null;

  const parser = new Parser({
    onopentag(name, attribs) {
      const href = attribs["href"];
      if (name === "link" && attribs["rel"] === "stylesheet" && href?.startsWith("/")) {
        const fileName = href.slice(1);
        const asset = bundle[fileName];
        if (asset?.type === "asset" && fileName.endsWith(".css") && asset.source !== undefined) {
          inlinedFiles.add(fileName);
          replacements.push({
            start: parser.startIndex,
            end: parser.endIndex + 1,
            text: `<style>${toUtf8(asset.source).trim()}</style>`,
          });
        }
        return;
      }
      const src = attribs["src"];
      if (
        name === "script" &&
        attribs["type"] === "module" &&
        src?.startsWith("/") &&
        src.endsWith(".js")
      ) {
        const fileName = src.slice(1);
        if (bundle[fileName]?.type === "chunk") {
          pendingScript = { start: parser.startIndex, fileName };
        }
      }
    },
    onclosetag(name) {
      if (name === "script" && pendingScript !== null) {
        const chunk = bundle[pendingScript.fileName];
        if (chunk?.type === "chunk" && chunk.code !== undefined) {
          inlinedFiles.add(pendingScript.fileName);
          replacements.push({
            start: pendingScript.start,
            end: parser.endIndex + 1,
            text: `<script type="module">${chunk.code.trim()}</script>`,
          });
        }
        pendingScript = null;
      }
    },
  });

  parser.write(sourceHtml);
  parser.end();
  return applyReplacements(sourceHtml, replacements);
}

function inlineAssetsAndCsp(): Plugin {
  return {
    name: "airdust-site-inline-and-csp",
    enforce: "post",
    generateBundle(_options, rawBundle) {
      const bundle = rawBundle as Record<string, BundleAsset>;
      const inlinedFiles = new Set<string>();
      const scriptHashes = new Set<string>();

      for (const item of Object.values(bundle)) {
        if (
          item.type !== "asset" ||
          !item.fileName.endsWith(".html") ||
          item.source === undefined
        ) {
          continue;
        }
        const html = inlineHtmlEntry(toUtf8(item.source), bundle, inlinedFiles);
        for (const hash of collectInlineScriptHashes(html)) {
          scriptHashes.add(hash);
        }
        item.source = html;
      }

      for (const fileName of inlinedFiles) {
        delete bundle[fileName];
      }

      const template = NodeFS.readFileSync(HEADERS_TEMPLATE_PATH, "utf8");
      const scriptSrc =
        scriptHashes.size > 0
          ? `${Array.from(scriptHashes).join(" ")} 'strict-dynamic' https:`
          : "'none'";
      this.emitFile({
        type: "asset",
        fileName: "_headers",
        source: template.replace(CSP_SCRIPT_SRC_TOKEN, scriptSrc),
      });
    },
  };
}

export default defineConfig({
  plugins: [inlineAssetsAndCsp()],
  build: {
    assetsInlineLimit: 0,
    modulePreload: false,
    cssMinify: "lightningcss",
    rollupOptions: {
      input: {
        main: NodePath.resolve(import.meta.dirname, "index.html"),
        notFound: NodePath.resolve(import.meta.dirname, "404.html"),
      },
    },
  },
});
