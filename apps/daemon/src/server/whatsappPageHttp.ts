// @effect-diagnostics nodeBuiltinImport:off
import type * as NodeHttp from "node:http";

import { asRecord } from "../adapters/jsonValue.ts";
import { type PageReport, takePageJob } from "../adapters/whatsapp/whatsappPage.ts";
import { readJsonBody, sendJson } from "./httpHelpers.ts";

function readReport(body: Record<string, unknown>): PageReport {
  const { jobId, answer } = body;
  const { mayBeSent, reason, isLeft } = asRecord(answer);
  if (typeof jobId !== "string" || typeof mayBeSent !== "boolean") return {};
  const hasReason = typeof reason === "string";
  return { jobId, answer: { mayBeSent, isLeft: isLeft === true, ...(hasReason && { reason }) } };
}

/** Answers the app with the next thing to do on its page of WhatsApp Web, once there is one. */
export async function handleWhatsAppPageRequest(
  req: NodeHttp.IncomingMessage,
  res: NodeHttp.ServerResponse,
): Promise<void> {
  const gone = new AbortController();
  res.once("close", () => gone.abort());
  const report = readReport(await readJsonBody(req));
  const job = await takePageJob(report, gone.signal);
  if (!gone.signal.aborted) sendJson(res, 200, { ok: true, job });
}
