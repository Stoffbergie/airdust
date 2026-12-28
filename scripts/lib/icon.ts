// @effect-diagnostics nodeBuiltinImport:off globalConsole:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

/** Without 16 and 32: macOS shrinks those into a second tile instead of making them from 128. */
const ICON_SIZES = [128, 256, 512] as const;

function run(name: string, command: string, args: ReadonlyArray<string>, logPrefix: string): void {
  console.log(`[${logPrefix}] ${name}`);
  const result = NodeChildProcess.spawnSync(command, args, { stdio: "inherit" });
  if (result.status !== 0) throw new Error(`${name} failed.`);
}

/**
 * Turns a 1024 px source PNG into a macOS `.icns` bundle using `sips` and `iconutil`. The source
 * has no light edge, because macOS adds one. The `icon-*.png` files the app shows itself are what
 * macOS draws for such an icon, edge and shadow included, taken with `NSWorkspace.icon(forFile:)`.
 */
export function buildIcns(
  sourcePng: string,
  targetIcns: string,
  workDirectory: string,
  logPrefix: string,
): void {
  const iconset = NodePath.join(workDirectory, "icon.iconset");
  NodeFS.rmSync(iconset, { recursive: true, force: true });
  NodeFS.mkdirSync(iconset, { recursive: true });
  try {
    for (const size of ICON_SIZES) {
      for (const scale of [1, 2]) {
        const pixels = String(size * scale);
        const suffix = scale === 1 ? "" : "@2x";
        const target = NodePath.join(iconset, `icon_${String(size)}x${String(size)}${suffix}.png`);
        run(
          `icon ${String(size)}${suffix}`,
          "sips",
          ["-z", pixels, pixels, sourcePng, "--out", target],
          logPrefix,
        );
      }
    }
    run("icns", "iconutil", ["-c", "icns", iconset, "-o", targetIcns], logPrefix);
  } finally {
    NodeFS.rmSync(iconset, { recursive: true, force: true });
  }
}
