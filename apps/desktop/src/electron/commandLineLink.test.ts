// @effect-diagnostics nodeBuiltinImport:off -- Uses temporary home folders to test symlink installation safely.
import * as NodeFS from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { linkedAt, linkTool } from "./commandLineLink.ts";

describe("commandLineLink", () => {
  it("links ~/.local/bin/teamdust, updates stale symlinks, and refuses to overwrite regular files", async () => {
    const home = await NodeFS.mkdtemp(NodePath.join(NodeOS.tmpdir(), "teamdust-cli-link-"));
    try {
      const toolA = "/Applications/Teamdust.app/Contents/Resources/cli/teamdust";
      const toolB = "/Users/dev/Applications/Teamdust.app/Contents/Resources/cli/teamdust";
      const expectedLink = NodePath.join(home, ".local/bin/teamdust");

      expect(await linkedAt(home, toolA)).toBeNull();

      const first = await linkTool(home, toolA);
      expect(first).toEqual({ linkedAt: expectedLink, problem: null });
      expect(await linkedAt(home, toolA)).toBe(expectedLink);
      expect(await linkedAt(home, toolB)).toBeNull();

      const updated = await linkTool(home, toolB);
      expect(updated).toEqual({ linkedAt: expectedLink, problem: null });
      expect(await linkedAt(home, toolB)).toBe(expectedLink);

      await NodeFS.unlink(expectedLink);
      await NodeFS.writeFile(expectedLink, "#!/bin/sh\n", "utf8");
      const refused = await linkTool(home, toolA);
      expect(refused.linkedAt).toBeNull();
      expect(refused.problem).toContain("left alone");
    } finally {
      await NodeFS.rm(home, { recursive: true, force: true });
    }
  });
});
