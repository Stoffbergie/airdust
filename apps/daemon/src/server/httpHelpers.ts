// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import type * as NodeHttp from "node:http";

const MAX_BODY_BYTES = 1_048_576;

/** Parses a JSON request body bounded to 1 MB. */
export function readJsonBody(req: NodeHttp.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Array<Buffer> = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error("Request body exceeds 1 MB limit"));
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

/** Sends a non-cached JSON response with explicit content-length. */
export function sendJson(res: NodeHttp.ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": String(Buffer.byteLength(body)),
    "cache-control": "no-store",
  });
  res.end(body);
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

/** Answers a request whose handler failed, so that no single request can stop the daemon. */
export async function answerWhenHandlerFails(
  res: NodeHttp.ServerResponse,
  handling: Promise<void>,
): Promise<void> {
  try {
    await handling;
  } catch (err) {
    process.stderr.write(`[airdustd] request failed: ${String(err)}\n`);
    if (res.headersSent) res.end();
    else sendJson(res, 400, { ok: false, error: "Request could not be handled" });
  }
}
