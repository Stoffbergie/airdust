// @effect-diagnostics nodeBuiltinImport:off
import type * as NodeHttp from "node:http";

import type { PageReport } from "@airdust/shared/whatsappPage";

import { asRecord } from "../adapters/jsonValue.ts";
import { takePageAnswer, waitForPageJob } from "../adapters/whatsapp/whatsappPage.ts";
import { readJsonBody, sendJson } from "./httpHelpers.ts";

function readReport(body: Record<string, unknown>): PageReport | undefined {
  const { jobId, answer } = body;
  const { mayBeSent, reason } = asRecord(answer);
  if (typeof jobId !== "string" || typeof mayBeSent !== "boolean") return undefined;
  return { jobId, answer: { mayBeSent, ...(typeof reason === "string" && { reason }) } };
}

/** Takes what the app says about a job, or answers with the next thing to do once there is one. */
export async function handleWhatsAppPageRequest(
  req: NodeHttp.IncomingMessage,
  res: NodeHttp.ServerResponse,
): Promise<void> {
  const gone = new AbortController();
  res.once("close", () => gone.abort());
  const report = readReport(await readJsonBody(req));
  if (report !== undefined) {
    takePageAnswer(report);
    sendJson(res, 200, { ok: true });
    return;
  }
  const job = await waitForPageJob(gone.signal);
  if (!gone.signal.aborted) sendJson(res, 200, { ok: true, job });
}
