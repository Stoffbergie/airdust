// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";

/**
 * Opens cookies by the tag they start with. Both keys come from the same Keychain password.
 * Chromium writes `v11` for an app outside the default data folder, as Teams does since December 2026.
 */
export interface ChromiumCookieKeys {
  readonly v10: Buffer;
  readonly v11: Buffer;
}

const ENCRYPTION_TAG_LENGTH = 3;

/** Derives the AES-128-CBC keys used by Chromium/Electron Safe Storage on macOS. */
export function deriveChromiumCookieKeys(safeStoragePassword: Buffer): ChromiumCookieKeys {
  const deriveKey = (salt: string) =>
    NodeCrypto.pbkdf2Sync(safeStoragePassword, salt, 1003, 16, "sha1");
  return { v10: deriveKey("saltysalt"), v11: deriveKey("pepper") };
}

/** Zeroes the keys, so they do not stay behind in memory. */
export function clearChromiumCookieKeys(keys: ChromiumCookieKeys): void {
  keys.v10.fill(0);
  keys.v11.fill(0);
}

/** Decrypts a Chromium macOS cookie value with the memory-only key its tag asks for. */
export function decryptChromiumCookieValue(encrypted: Buffer, keys: ChromiumCookieKeys): string {
  const tag = encrypted.toString("latin1", 0, ENCRYPTION_TAG_LENGTH);
  if (tag !== "v10" && tag !== "v11") return encrypted.toString("utf8");
  const iv = Buffer.alloc(16, 0x20);
  const decipher = NodeCrypto.createDecipheriv("aes-128-cbc", keys[tag], iv);
  const encryptedBody = encrypted.subarray(ENCRYPTION_TAG_LENGTH);
  const plain = Buffer.concat([decipher.update(encryptedBody), decipher.final()]);
  return plain.toString("utf8");
}
