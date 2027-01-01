const PROOFPOINT_RUN_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

function decodeBase64Utf8(encoded: string): string | null {
  try {
    const standard = encoded.replace(/-/g, "+").replace(/_/g, "/");
    const padded = standard.padEnd(Math.ceil(standard.length / 4) * 4, "=");
    return Buffer.from(padded, "base64").toString("utf8");
  } catch {
    return null;
  }
}

function applyProofpointReplacements(
  address: string,
  replacements: ReadonlyArray<string>,
): string | null {
  let cursor = 0;
  let restored = "";
  for (let i = 0; i < address.length; i += 1) {
    if (address[i] !== "*") {
      restored += address[i] ?? "";
      continue;
    }
    let len = 1;
    if (address[i + 1] === "*") {
      const run = PROOFPOINT_RUN_ALPHABET.indexOf(address[i + 2] ?? "");
      if (run === -1) return null;
      len = run + 2;
      i += 2;
    }
    if (cursor + len > replacements.length) return null;
    restored += replacements.slice(cursor, cursor + len).join("");
    cursor += len;
  }
  return cursor === replacements.length ? restored : null;
}

function decodeProofpointV3(href: string): string | null {
  const start = href.indexOf("/v3/__");
  const addrStart = start + 6;
  const addrEnd = start === -1 ? -1 : href.indexOf("__;", addrStart);
  const repStart = addrEnd + 3;
  const repEnd = addrEnd === -1 ? -1 : href.indexOf("!", repStart);
  if (start === -1 || addrEnd === -1 || repEnd === -1) return null;
  const encoded = href.slice(repStart, repEnd);
  const decoded = encoded === "" ? "" : decodeBase64Utf8(encoded);
  if (decoded === null) return null;
  return applyProofpointReplacements(href.slice(addrStart, addrEnd), Array.from(decoded));
}

/** Unwraps Proofpoint URL Defense v3 links into their clean target URL when valid. */
export function unwrapWrappedUrl(raw: string): string {
  const normalized = raw.replace(/[\t\n\r]/g, "").trim();
  if (!/^https?:\/\/urldefense\.com\/v3\/__/i.test(normalized)) return normalized;
  const candidate = decodeProofpointV3(normalized);
  if (candidate === null) return normalized;
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : normalized;
  } catch {
    return normalized;
  }
}
