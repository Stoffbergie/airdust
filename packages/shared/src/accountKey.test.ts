import * as Schema from "effect/Schema";
import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";

import { AccountId } from "@airdust/contracts";

import { toAccountIndexKey } from "./accountKey.ts";

const decodeAccountId = Schema.decodeSync(AccountId);

describe("toAccountIndexKey", () => {
  it("always emits a single lowercase alphanumeric FTS5 token", async () => {
    await fc.assert(
      fc.property(fc.string({ minLength: 1 }), (raw) => {
        const key = toAccountIndexKey(decodeAccountId(raw));
        expect(key).toMatch(/^acc[0-9a-f]{8}$/);
      }),
    );
  });

  it("maps distinct accounts to distinct keys", () => {
    const mailKey = toAccountIndexKey(decodeAccountId("mail:personal@example.com"));
    const teamsKey = toAccountIndexKey(decodeAccountId("teams:tenant-alpha"));
    expect(mailKey).not.toBe(teamsKey);
  });
});
