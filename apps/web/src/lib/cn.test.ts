import { describe, expect, it } from "vite-plus/test";

import { cn } from "./cn.ts";

describe("cn", () => {
  it("joins non-empty class tokens and skips falsy values", () => {
    const hidden = false as boolean;
    expect(cn("flex items-center", hidden && "hidden", null, undefined, "", "text-fg")).toBe(
      "flex items-center text-fg",
    );
  });

  it("returns an empty string when all parts are falsy or blank", () => {
    expect(cn(false, null, undefined, " ")).toBe("");
  });
});
