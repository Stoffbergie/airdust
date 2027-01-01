// @effect-diagnostics nodeBuiltinImport:off globalTimers:off
import * as NodeCrypto from "node:crypto";
import type * as NodeHttp from "node:http";

import { toFailureAnswer } from "@airdust/shared/app/knownFailure";

const MAX_BODY_BYTES = 1_048_576;

/** Parses a JSON request body, which can be 1 MB unless the caller allows more. */
export function readJsonBody(
  req: NodeHttp.IncomingMessage,
  maxBytes = MAX_BODY_BYTES,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Array<Buffer> = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error("Request body is too large"));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>);
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

/** Reads a raw request body, or returns undefined when it is larger than allowed. */
export async function readRequestBytes(
  req: NodeHttp.IncomingMessage,
  maxBytes: number,
): Promise<Buffer | undefined> {
  const chunks: Array<Buffer> = [];
  let totalBytes = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    totalBytes += chunk.length;
    if (totalBytes <= maxBytes) chunks.push(chunk);
  }
  return totalBytes > maxBytes ? undefined : Buffer.concat(chunks);
}

/** Reads the token a connection shows, or nothing when it shows none. */
export function readBearerToken(req: NodeHttp.IncomingMessage): string {
  const header = String(req.headers["authorization"] ?? "");
  return header.startsWith("Bearer ") ? header.slice(7).trim() : "";
}

/** Parses the address of a request, or returns null when it is malformed. */
export function parseRequestUrl(req: NodeHttp.IncomingMessage): URL | null {
  return URL.parse(req.url ?? "/", "http://127.0.0.1");
}

/** Sends a non-cached JSON response with explicit content-length. */
export function sendJson(res: NodeHttp.ServerResponse, status: number, payload: unknown): void {
  sendJsonText(res, status, JSON.stringify(payload));
}

/** Answers a request that failed, with whether that was foreseen. */
export function sendFailure(res: NodeHttp.ServerResponse, error: unknown, fallback: string): void {
  sendJson(res, 400, toFailureAnswer(error, fallback));
}

function sendJsonText(res: NodeHttp.ServerResponse, status: number, body: string): void {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": String(Buffer.byteLength(body)),
    "cache-control": "no-store",
  });
  res.end(body);
}

/** Shorter answers cost no more to send again than to recognise. */
const MIN_TAGGED_LENGTH = 2_000;

/**
 * Answers a window. When it sends the tag of the answer it holds, or an empty one, a long answer
 * comes with a tag, and is left out when that is the one it holds.
 */
export function sendWindowAnswer(
  res: NodeHttp.ServerResponse,
  answer: { readonly result: unknown; readonly revision: number; readonly heldTag: unknown },
): void {
  const { result, revision, heldTag } = answer;
  const text = typeof heldTag === "string" ? JSON.stringify(result) : undefined;
  if (text === undefined || text.length < MIN_TAGGED_LENGTH) {
    sendJson(res, 200, { ok: true, result, revision });
    return;
  }
  const tag = NodeCrypto.createHash("sha256").update(text).digest("base64");
  if (tag === heldTag) {
    sendJson(res, 200, { ok: true, isHeld: true, revision });
    return;
  }
  const head = JSON.stringify({ ok: true, revision, tag }).slice(0, -1);
  sendJsonText(res, 200, `${head},"result":${text}}`);
}

/** Compares two UTF-8 bearer tokens in constant time. */
export function timingSafeTokenMatch(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(actual, "utf8");
  return a.length === b.length && NodeCrypto.timingSafeEqual(a, b);
}

/** Rejects Host headers outside explicit loopback addresses on the bound daemon port. */
export function isAllowedLoopbackHost(hostHeader: string | undefined, actualPort: number): boolean {
  if (hostHeader === undefined || hostHeader.length === 0) {
    return false;
  }
  const normalized = hostHeader.toLowerCase();
  const portStr = String(actualPort);
  return (
    normalized === `127.0.0.1:${portStr}` ||
    normalized === `localhost:${portStr}` ||
    normalized === `[::1]:${portStr}`
  );
}

/** Permits omitted Origin (same-origin / non-browser) or explicit loopback HTTP origins. */
export function isAllowedLoopbackOrigin(originHeader: string | undefined): boolean {
  if (originHeader === undefined || originHeader.length === 0) {
    return true;
  }
  try {
    const parsed = new URL(originHeader);
    if (parsed.protocol !== "http:") {
      return false;
    }
    return (
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "localhost" ||
      parsed.hostname === "[::1]"
    );
  } catch {
    return false;
  }
}

/** Stops accepting requests and resolves once running ones are answered, dropping idle connections. */
export async function closeHttpServer(server: NodeHttp.Server): Promise<void> {
  const idleTimer = setInterval(() => server.closeIdleConnections(), 50);
  await new Promise<void>((resolve) => server.close(() => resolve()));
  clearInterval(idleTimer);
}
