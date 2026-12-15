import { describe, expect, it } from "vite-plus/test";

import { assertSessionTokenIdentity, TeamsApiClient } from "./TeamsApi.ts";
import { extractTokenOid, getAuthTokenForTenant, type ExtractedToken } from "./tokenStore.ts";

const BASE_AUTH_TOKEN: ExtractedToken = {
  host: ".teams.microsoft.com",
  name: "authtoken",
  token: "header.payload.sig",
  tenantId: "tenant-acme",
  oid: "11111111-1111-1111-1111-111111111111",
  skypeId: "orgid:11111111-1111-1111-1111-111111111111",
  upn: "dirk@acme.dev",
  expiresAt: "2099-01-01T00:00:00.000Z",
};

describe("TeamsApi session identity guards", () => {
  it("requires a non-empty tenantId in TeamsApiClient and getAuthTokenForTenant", async () => {
    expect(() => new TeamsApiClient("")).toThrow("non-empty tenantId");
    expect(() => new TeamsApiClient("   ")).toThrow("non-empty tenantId");
    await expect(getAuthTokenForTenant("")).rejects.toThrow("non-empty tenantId");
    await expect(getAuthTokenForTenant("   ")).rejects.toThrow("non-empty tenantId");
  });

  it("extracts oid claims and enforces tenant and identity consistency", () => {
    expect(extractTokenOid({ oid: "  abc-123  " })).toBe("abc-123");
    expect(extractTokenOid({ oid: "   " })).toBeUndefined();
    expect(extractTokenOid(null)).toBeUndefined();

    const verified = assertSessionTokenIdentity("tenant-acme", BASE_AUTH_TOKEN, {
      tid: "tenant-acme",
      skypeid: "ORGID:11111111-1111-1111-1111-111111111111",
      oid: "11111111-1111-1111-1111-111111111111",
    });
    expect(verified.skypeId).toBe("orgid:11111111-1111-1111-1111-111111111111");

    expect(() =>
      assertSessionTokenIdentity("tenant-studio", BASE_AUTH_TOKEN, {
        tid: "tenant-studio",
      }),
    ).toThrow("authtoken tenant mismatch");

    expect(() =>
      assertSessionTokenIdentity("tenant-acme", BASE_AUTH_TOKEN, {
        tid: "tenant-studio",
        skypeid: "orgid:11111111-1111-1111-1111-111111111111",
      }),
    ).toThrow("skypeToken tenant mismatch");

    expect(() =>
      assertSessionTokenIdentity("tenant-acme", BASE_AUTH_TOKEN, {
        tid: "tenant-acme",
        skypeid: "orgid:22222222-2222-2222-2222-222222222222",
      }),
    ).toThrow("skypeToken identity mismatch");

    expect(() =>
      assertSessionTokenIdentity("tenant-acme", BASE_AUTH_TOKEN, {
        tid: "tenant-acme",
        oid: "22222222-2222-2222-2222-222222222222",
      }),
    ).toThrow("skypeToken oid mismatch");
  });
});
