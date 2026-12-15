// @effect-diagnostics nodeBuiltinImport:off -- Build-time Vite config reads the headers template directly.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { Parser } from "htmlparser2";
import { defineConfig, type Plugin } from "vite-plus";

const HEADERS_TEMPLATE_PATH = resolve(import.meta.dirname, "_headers");
const CSP_HASHES_TOKEN = "%%CSP_SCRIPT_HASHES%%";

function sha256Hash(source: string): string {
  return `'sha256-${createHash("sha256").update(source, "utf8").digest("base64")}'`;
}

function toUtf8(source: string | Uint8Array): string {
  return typeof source === "string" ? source : Buffer.from(source).toString("utf8");
}

interface TextReplacement {
  readonly start: number;
  readonly end: number;
  readonly text: string;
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
      if (name !== "script") {
        return;
      }
      const type = (attribs.type ?? "").toLowerCase();
      if (type === "application/ld+json" || "src" in attribs) {
        return;
      }
      inInlineScript = true;
      scriptBuffer = "";
    },
    ontext(text) {
      if (inInlineScript) {
        scriptBuffer += text;
      }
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

function inlineAssetsAndCsp(): Plugin {
  return {
    name: "teamdust-site-inline-and-csp",
    enforce: "post",
    generateBundle(_options, bundle) {
      const inlinedFiles = new Set<string>();
      const scriptHashes = new Set<string>();

      for (const item of Object.values(bundle)) {
        if (item.type !== "asset" || !item.fileName.endsWith(".html")) {
          continue;
        }
        const sourceHtml = toUtf8(item.source);
        const replacements: Array<TextReplacement> = [];
        let pendingModuleScript: { readonly start: number; readonly fileName: string } | null =
          null;

        const parser = new Parser({
          onopentag(name, attribs) {
            if (name === "link" && attribs.rel === "stylesheet" && attribs.href?.startsWith("/")) {
              const fileName = attribs.href.slice(1);
              const asset = bundle[fileName];
              if (asset?.type === "asset" && fileName.endsWith(".css")) {
                inlinedFiles.add(fileName);
                replacements.push({
                  start: parser.startIndex,
                  end: parser.endIndex + 1,
                  text: `<style>${toUtf8(asset.source).trim()}</style>`,
                });
              }
              return;
            }
            if (
              name === "script" &&
              attribs.type === "module" &&
              attribs.src?.startsWith("/") &&
              attribs.src.endsWith(".js")
            ) {
              const fileName = attribs.src.slice(1);
              const chunk = bundle[fileName];
              if (chunk?.type === "chunk") {
                pendingModuleScript = { start: parser.startIndex, fileName };
              }
            }
          },
          onclosetag(name) {
            if (name === "script" && pendingModuleScript) {
              const chunk = bundle[pendingModuleScript.fileName];
              if (chunk?.type === "chunk") {
                inlinedFiles.add(pendingModuleScript.fileName);
                replacements.push({
                  start: pendingModuleScript.start,
                  end: parser.endIndex + 1,
                  text: `<script type="module">${chunk.code.trim()}</script>`,
                });
              }
              pendingModuleScript = null;
            }
          },
        });

        parser.write(sourceHtml);
        parser.end();

        const html = applyReplacements(sourceHtml, replacements);
        for (const hash of collectInlineScriptHashes(html)) {
          scriptHashes.add(hash);
        }

        item.source = html;
      }

      for (const fileName of inlinedFiles) {
        delete bundle[fileName];
      }

      const template = readFileSync(HEADERS_TEMPLATE_PATH, "utf8");
      const hashes = Array.from(scriptHashes).join(" ");
      this.emitFile({
        type: "asset",
        fileName: "_headers",
        source: template.replace(CSP_HASHES_TOKEN, hashes),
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
        main: resolve(import.meta.dirname, "index.html"),
        notFound: resolve(import.meta.dirname, "404.html"),
      },
    },
  },
});
