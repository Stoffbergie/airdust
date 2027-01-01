// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { StoreDb } from "../../store/StoreDb.ts";
import { reportSyncError } from "../../sync/syncAllProviders.ts";
import { readAgentChatFile } from "../agents/agentChatFile.ts";
import { findChatFile } from "../files/chatFileSource.ts";
import { openVoiceTextChoice, readVoiceTextChoice } from "./store/voiceTextChoice.ts";
import {
  dropLeftVoiceTexts,
  isVoiceWritten,
  findUnwrittenVoice,
  saveVoiceText,
  type VoiceFile,
} from "./store/voiceTexts.ts";
import { canHearWords, hearWords } from "./voiceHelper.ts";

/** Below this macOS heard no words, or another language. Clear speech is near 0.9. */
const SURE_ENOUGH = 0.6;
const TRY_AGAIN_AFTER_MS = 5 * 60_000;
const LONGEST_WAIT_MS = 24 * 60 * 60_000;

/** How often one failed, and when it is tried again. The wait doubles every time. */
interface Failure {
  readonly count: number;
  readonly nextAtMs: number;
}

/** Writes out voice messages on this Mac, one after the other and each of them once. */
export class VoiceWriter {
  private readonly options: {
    readonly store: StoreDb;
    readonly dataDir: string;
    readonly onChanged: () => void;
  };
  private readonly folder: string;
  private readonly failures = new Map<string, Failure>();
  /** The last one that was asked for, which the next one waits for. */
  private last: Promise<unknown> = Promise.resolve();
  private isWritingNews = false;
  private isStopped = false;

  constructor(options: VoiceWriter["options"]) {
    this.options = options;
    this.folder = NodePath.join(options.dataDir, "voice");
  }

  /** Starts with what comes in from now on, so that years of old ones are left alone. */
  start(): void {
    const { db } = this.options.store;
    this.isStopped = !canHearWords();
    openVoiceTextChoice(db, !this.isStopped);
    if (this.isStopped) return;
    NodeFS.rmSync(this.folder, { recursive: true, force: true });
    dropLeftVoiceTexts(db);
    this.noteChange();
  }

  stop(): void {
    this.isStopped = true;
  }

  /** Writes out what came in, unless that goes on already. */
  noteChange(): void {
    if (this.isStopped || this.isWritingNews) return;
    const next = this.findNext();
    if (next === undefined) return;
    this.isWritingNews = true;
    void this.takeTurn(async () => this.isOn() && (await this.writeOut(next)))
      .catch((err: unknown) => {
        this.noteFailure(next);
        reportSyncError("voice", err);
      })
      .finally(() => {
        this.isWritingNews = false;
        this.noteChange();
      });
  }

  /** Writes out one voice message the person asked for. Says whether it could be read. */
  async writeAsked(file: VoiceFile): Promise<boolean> {
    return this.takeTurn(() => this.writeOut(file));
  }

  private isOn(): boolean {
    return readVoiceTextChoice(this.options.store.db)?.isOn === true;
  }

  private takeTurn(write: () => Promise<boolean>): Promise<boolean> {
    const turn = this.last.then(() => (this.isStopped ? false : write()));
    this.last = turn.catch(() => undefined);
    return turn;
  }

  private findNext(): VoiceFile | undefined {
    const { db } = this.options.store;
    const choice = readVoiceTextChoice(db);
    if (choice?.isOn !== true) return undefined;
    const resting = [...this.failures].filter(([, { nextAtMs }]) => Date.now() < nextAtMs);
    return findUnwrittenVoice(db, { fromMs: choice.fromMs, skippedIds: resting.map(([id]) => id) });
  }

  private noteFailure({ partId }: VoiceFile): void {
    const count = (this.failures.get(partId)?.count ?? 0) + 1;
    const waitMs = Math.min(TRY_AGAIN_AFTER_MS * 2 ** (count - 1), LONGEST_WAIT_MS);
    this.failures.set(partId, { count, nextAtMs: Date.now() + waitMs });
    setTimeout(() => this.noteChange(), waitMs).unref();
  }

  private async writeOut(file: VoiceFile): Promise<boolean> {
    const { store, dataDir, onChanged } = this.options;
    if (isVoiceWritten(store.db, file)) return true;
    const source = findChatFile(store, file, "whole");
    if (source === undefined) {
      this.noteFailure(file);
      return false;
    }
    const bytes = await readAgentChatFile(source, { source: { store, dataDir }, ...file });
    if ("problem" in bytes) {
      this.noteFailure(file);
      return false;
    }
    if (this.isStopped) return false;
    const heard = await this.hear(bytes, NodePath.extname(source.name));
    if (this.isStopped) return false;
    if (!heard.ok) {
      this.noteFailure(file);
      return false;
    }
    saveVoiceText(store, file, heard.confidence >= SURE_ENOUGH ? heard.text : "");
    onChanged();
    return true;
  }

  /** Hands the sound to macOS as a file, which is gone right after. */
  private async hear(bytes: Buffer, ending: string) {
    const path = NodePath.join(this.folder, `${NodeCrypto.randomUUID()}${ending}`);
    try {
      await NodeFS.promises.mkdir(this.folder, { recursive: true, mode: 0o700 });
      await NodeFS.promises.writeFile(path, bytes, { mode: 0o600 });
      const heard = await hearWords(path);
      if (heard.ok) {
        process.stderr.write(`[airdustd] voice: heard ${heard.confidence.toFixed(2)}\n`);
      }
      return heard;
    } finally {
      await NodeFS.promises.rm(path, { force: true });
    }
  }
}
