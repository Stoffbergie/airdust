// @effect-diagnostics nodeBuiltinImport:off globalConsole:off -- Generates the Rust CLI manifest JSON from @teamdust/cli.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { buildCliManifest } from "../apps/cli/src/manifest.ts";

const repoRoot = NodePath.join(import.meta.dirname, "..");
const outPath = NodePath.join(repoRoot, "apps/mcp-pipe/src/manifest.json");
NodeFS.mkdirSync(NodePath.dirname(outPath), { recursive: true });
NodeFS.writeFileSync(outPath, `${JSON.stringify(buildCliManifest(), null, 2)}\n`, "utf8");
console.log(`[generate:cli-manifest] wrote ${outPath}`);
