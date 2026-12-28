import { expect, it } from "vite-plus/test";

import { describeSlowdowns, measureSpeed, readSpeedLimits } from "./speed/speedLimits.ts";

const ADVICE =
  "Airdust does more work than before. Make it cheaper, or raise the limit in scripts/speed/limits.json when it is worth it:";

it("does no more work than the speed limits allow", { timeout: 120_000 }, async () => {
  const slowdowns = describeSlowdowns(await measureSpeed(), readSpeedLimits());
  const report = slowdowns.length === 0 ? "" : [ADVICE, ...slowdowns].join("\n");
  expect(report).toBe("");
});
