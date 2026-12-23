const IMAGE_SIGNATURES: ReadonlyArray<{
  readonly mime: string;
  readonly bytes: ReadonlyArray<number>;
  readonly tag8?: string;
}> = [
  { mime: "image/png", bytes: [0x89, 0x50, 0x4e, 0x47] },
  { mime: "image/jpeg", bytes: [0xff, 0xd8, 0xff] },
  { mime: "image/gif", bytes: [0x47, 0x49, 0x46, 0x38] },
  { mime: "image/webp", bytes: [0x52, 0x49, 0x46, 0x46], tag8: "WEBP" },
  { mime: "image/x-icon", bytes: [0x00, 0x00, 0x01, 0x00] },
];

/** Tells what kind of picture these bytes are, or null when they are none. Never a drawing in text. */
export function sniffRasterImage(bytes: Buffer): string | null {
  if (bytes.length < 16) return null;
  for (const sig of IMAGE_SIGNATURES) {
    const matches = sig.bytes.every((val, idx) => bytes[idx] === val);
    if (!matches) continue;
    if (sig.tag8 !== undefined && bytes.subarray(8, 12).toString("ascii") !== sig.tag8) continue;
    return sig.mime;
  }
  return null;
}
