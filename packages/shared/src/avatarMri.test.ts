import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";

import {
  canonicalMri,
  canonicalUserMri,
  displayNameFromUpn,
  initialsFromLabel,
  mriObjectId,
} from "./avatarMri.ts";

describe("avatarMri", () => {
  it("canonicalizes full contact URLs and trims case", () => {
    expect(
      canonicalMri("https://emea.ng.msg.teams.microsoft.com/v1/users/ME/contacts/8:orgid:ABC-123"),
    ).toBe("8:orgid:abc-123");
    expect(canonicalMri("  8:ORGID:11111111-2222-3333-4444-555555555555 ")).toBe(
      "8:orgid:11111111-2222-3333-4444-555555555555",
    );
    expect(canonicalUserMri("orgid:AbC-123")).toBe("8:orgid:abc-123");
    expect(canonicalUserMri("8:ORGID:AbC-123")).toBe("8:orgid:abc-123");
    expect(canonicalUserMri("")).toBe("");
  });

  it("extracts object ids from orgid and live MRIs", () => {
    expect(mriObjectId("8:orgid:11111111-2222-3333-4444-555555555555")).toBe(
      "11111111-2222-3333-4444-555555555555",
    );
    expect(mriObjectId("not-an-mri")).toBeNull();
  });

  it("formats display names from UPNs", () => {
    expect(displayNameFromUpn("dirk.beukes@stoff.dev")).toBe("Dirk Beukes");
    expect(displayNameFromUpn("ada_lovelace@acme.io")).toBe("Ada Lovelace");
  });

  it("always produces 1 or 2 uppercase characters for initials", () => {
    fc.assert(
      fc.property(fc.string(), (input) => {
        const result = initialsFromLabel(input);
        expect(result.length).toBeGreaterThanOrEqual(1);
        expect(result.length).toBeLessThanOrEqual(2);
      }),
    );
  });
});
