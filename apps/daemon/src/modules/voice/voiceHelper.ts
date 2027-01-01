// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { runMacHelper } from "../../mac/macHelper.ts";

/** The version of Darwin in macOS 26, the first one that can write out speech by itself. */
const FIRST_DARWIN = 25;
/** The first time, macOS can have to fetch the speech model of a language. */
const TIMEOUT_MS = 180_000;

/** What macOS heard in a sound, in the language of this Mac that fits it best. */
export interface HeardWords {
  readonly ok: true;
  readonly text: string;
  /** How sure macOS is of the words, from 0 to 1. */
  readonly confidence: number;
}

function resolveVoiceHelperPath(): string {
  const envPath = process.env["AIRDUST_VOICE_HELPER"];
  if (envPath !== undefined && envPath.length > 0) return envPath;
  const moduleDir = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
  return NodePath.resolve(
    moduleDir,
    "../../../../../helpers/voice/.build/release/airdust-voice-helper",
  );
}

/** Whether this Mac can write out what is said in a sound. */
export function canHearWords(): boolean {
  if (process.platform !== "darwin") return false;
  return (
    parseInt(NodeOS.release(), 10) >= FIRST_DARWIN && NodeFS.existsSync(resolveVoiceHelperPath())
  );
}

/** Has macOS write out what is said in a sound file, which never leaves this Mac. */
export function hearWords(path: string) {
  return runMacHelper<HeardWords>(resolveVoiceHelperPath(), {
    flag: "--write",
    payload: { path },
    timeoutMs: TIMEOUT_MS,
    cancelOnStop: true,
  });
}
