// @effect-diagnostics nodeBuiltinImport:off
import type * as NodeHttp from "node:http";

import type { DaemonRuntime } from "../../server/DaemonRuntime.ts";
import { sendJson } from "../../server/httpHelpers.ts";

/** Names a wait whose news was shown, as the one who asked can be gone by the time there is some. */
export const WAIT = "wait";
export const HEARD = "wait.heard";

/** What an assistant waits for. */
interface AwaitedNews {
  readonly token: string;
  readonly id: string;
}

/**
 * Answers once there is news. It looks when something changed in Airdust and does nothing in
 * between, so that waiting for days costs nothing.
 */
export async function answerWithNews(
  runtime: DaemonRuntime,
  res: NodeHttp.ServerResponse,
  { token, id }: AwaitedNews,
): Promise<void> {
  const { openWaits } = runtime.agentNews;
  return new Promise((resolve) => {
    const endUnanswered = () => res.destroy();
    const finish = () => {
      openWaits.delete(endUnanswered);
      unsubscribe();
      resolve();
    };
    const answerIfThereIsNews = () => {
      const found = runtime.agentNews.findAwaited(token, id);
      if (found === undefined) return;
      res.off("close", finish);
      if ("text" in found) sendJson(res, 200, { ok: true, data: found.text });
      else sendJson(res, found.ok ? 200 : 403, found);
      finish();
    };
    const unsubscribe = runtime.subscribe(answerIfThereIsNews);
    openWaits.add(endUnanswered);
    res.once("close", finish);
    answerIfThereIsNews();
  });
}

/** Keeps that the news was shown to the one who waited for it. */
export function noteNewsHeard(
  runtime: DaemonRuntime,
  res: NodeHttp.ServerResponse,
  { token, id }: AwaitedNews,
): void {
  const found = runtime.agentNews.findAwaited(token, id);
  if (found !== undefined && "text" in found) found.noteHeard();
  sendJson(res, 200, { ok: true, data: null });
}
