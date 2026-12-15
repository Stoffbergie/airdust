// @effect-diagnostics nodeBuiltinImport:off -- Uses temporary directories to verify update pack creation and reconstruction.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";

import { describe, expect, it } from "vite-plus/test";

import {
  applyUpdatePack,
  assertSafeRelativePath,
  buildUpdatePack,
  isVersionNewer,
  parseSemver,
  parseUpdateFeed,
  PINNED_CODESIGN_REQUIREMENT,
  sha256File,
} from "./updatePack.ts";

function makeTempDir(prefix: string): string {
  return NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
}

describe("updatePack", () => {
  it("pins Teamdust Developer ID codesign requirement with leading '='", () => {
    expect(PINNED_CODESIGN_REQUIREMENT.startsWith('=identifier "dev.stoff.teamdust"')).toBe(true);
    expect(PINNED_CODESIGN_REQUIREMENT).toContain('subject.OU] = "8HFP39249L"');
  });

  it("parses and compares semantic versions", () => {
    expect(parseSemver("v2.1.3")).toEqual({ major: 2, minor: 1, patch: 3 });
    expect(parseSemver("2.0.0-beta.1")).toBeNull();
    expect(isVersionNewer("2.0.1", "2.0.0")).toBe(true);
    expect(isVersionNewer("2.1.0", "2.0.9")).toBe(true);
    expect(isVersionNewer("2.0.0", "2.0.0")).toBe(false);
    expect(isVersionNewer("1.9.9", "2.0.0")).toBe(false);
  });

  it("validates update feed payloads and rejects unsafe paths", () => {
    const validSha = "a".repeat(64);
    expect(
      parseUpdateFeed({
        version: "2.0.1",
        releaseDate: "2026-12-15T00:00:00.000Z",
        electronVersion: "45.6.1",
        pack: { url: "Teamdust-2.0.1-arm64.pack.zst", size: 1234, sha256: validSha },
        zip: { url: "Teamdust-2.0.1-arm64.zip", size: 5678, sha256: validSha },
      }),
    ).not.toBeNull();
    expect(parseUpdateFeed({ version: "not-semver" })).toBeNull();

    expect(() => assertSafeRelativePath("../escape")).toThrow();
    expect(() => assertSafeRelativePath("/abs/path")).toThrow();
    expect(() => assertSafeRelativePath("a//b")).toThrow();
  });

  it("builds and applies a pack reusing pristine files, shipping changed files, and preserving symlinks", async () => {
    const tempDir = makeTempDir("teamdust-pack-test-");
    try {
      const pristine = NodePath.join(tempDir, "Electron.app");
      const installed = NodePath.join(tempDir, "Installed.app");
      const target = NodePath.join(tempDir, "New.app");
      const staged = NodePath.join(tempDir, "Staged.app");
      const packPath = NodePath.join(tempDir, "Teamdust-2.0.1-arm64.pack.zst");

      for (const root of [pristine, installed, target]) {
        NodeFS.mkdirSync(NodePath.join(root, "Contents/Resources"), { recursive: true });
        NodeFS.writeFileSync(
          NodePath.join(root, "Contents/Resources/runtime.bin"),
          Buffer.from("shared-electron-runtime-payload"),
        );
      }
      NodeFS.writeFileSync(NodePath.join(installed, "Contents/Info.plist"), "<plist>2.0.0</plist>");
      NodeFS.writeFileSync(NodePath.join(target, "Contents/Info.plist"), "<plist>2.0.1</plist>");
      NodeFS.symlinkSync("Info.plist", NodePath.join(target, "Contents/InfoLink"));

      const built = buildUpdatePack({
        newAppPath: target,
        pristineElectronPath: pristine,
        version: "2.0.1",
        electronVersion: "45.6.1",
        outPackPath: packPath,
        compressionLevel: 1,
      });
      expect(built.reusedFiles).toBe(1);
      expect(built.shippedFiles).toBe(1);
      expect(built.symlinkCount).toBe(1);

      const applied = await applyUpdatePack({
        packBuffer: NodeFS.readFileSync(packPath),
        installedAppPath: installed,
        stagedAppPath: staged,
      });
      expect(applied).toEqual({
        ok: true,
        version: "2.0.1",
        electronVersion: "45.6.1",
        reusedFiles: 1,
        patchedFiles: 0,
        shippedFiles: 1,
      });
      expect(sha256File(NodePath.join(staged, "Contents/Resources/runtime.bin"))).toBe(
        sha256File(NodePath.join(target, "Contents/Resources/runtime.bin")),
      );
      expect(NodeFS.readFileSync(NodePath.join(staged, "Contents/Info.plist"), "utf8")).toBe(
        "<plist>2.0.1</plist>",
      );
      expect(NodeFS.readlinkSync(NodePath.join(staged, "Contents/InfoLink"))).toBe("Info.plist");

      NodeFS.writeFileSync(
        NodePath.join(installed, "Contents/Resources/runtime.bin"),
        Buffer.from("mutated-installed-runtime"),
      );
      const incompatible = await applyUpdatePack({
        packBuffer: NodeFS.readFileSync(packPath),
        installedAppPath: installed,
        stagedAppPath: NodePath.join(tempDir, "StagedIncompatible.app"),
      });
      expect(incompatible.ok).toBe(false);
    } finally {
      NodeFS.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("rejects packs with escaping symlink targets", async () => {
    const tempDir = makeTempDir("teamdust-pack-escape-");
    try {
      const manifest = JSON.stringify({
        version: "2.0.1",
        electronVersion: "45.6.1",
        entries: [
          { kind: "dir", path: "Contents", mode: 0o755 },
          { kind: "symlink", path: "Contents/Escape", target: "../../outside" },
        ],
      });
      const manifestBytes = Buffer.from(manifest, "utf8");
      const header = Buffer.alloc(12);
      Buffer.from("TDPK", "ascii").copy(header, 0);
      header.writeUInt32BE(1, 4);
      header.writeUInt32BE(manifestBytes.length, 8);
      const compressed = NodeZlib.zstdCompressSync(Buffer.concat([header, manifestBytes]));

      await expect(
        applyUpdatePack({
          packBuffer: compressed,
          installedAppPath: tempDir,
          stagedAppPath: NodePath.join(tempDir, "Staged.app"),
        }),
      ).rejects.toThrow(/escapes bundle/);
    } finally {
      NodeFS.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
