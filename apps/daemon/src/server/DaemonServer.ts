// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";

import { DaemonRuntime, type DaemonRuntimeOptions } from "./DaemonRuntime.ts";

/**
 * Options for starting the dual-transport `airdustd` server (loopback HTTP/SSE + `0700` Unix
 * socket).
 */
export interface DaemonServerOptions extends DaemonRuntimeOptions {
  readonly port?: number | undefined;
  readonly socketPath?: string | undefined;
  readonly uiToken?: string | undefined;
}

const MAX_BODY_BYTES = 1_048_576;

function readJsonBody(req: NodeHttp.IncomingMessage): Promise<Record<string, unknown>> {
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

function sendJson(res: NodeHttp.ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": String(Buffer.byteLength(body)),
    "cache-control": "no-store",
  });
  res.end(body);
}

function timingSafeTokenMatch(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(actual, "utf8");
  return a.length === b.length && NodeCrypto.timingSafeEqual(a, b);
}

function isAllowedLoopbackHost(hostHeader: string | undefined, actualPort: number): boolean {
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

function isAllowedLoopbackOrigin(originHeader: string | undefined): boolean {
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

/**
 * Dual-transport server hosting the authenticated UI loopback RPC/SSE endpoint and owner-only
 * `d.sock` local agent API.
 */
export class DaemonServer {
  readonly runtime: DaemonRuntime;
  readonly port: number;
  readonly socketPath: string;
  readonly uiToken: string;
  private actualPort: number;
  private readonly httpServer: NodeHttp.Server;
  private readonly unixServer: NodeHttp.Server;
  private readonly sseClients = new Set<NodeHttp.ServerResponse>();

  constructor(options: DaemonServerOptions = {}) {
    this.runtime = new DaemonRuntime(options);
    this.port = options.port ?? Number(process.env["AIRDUST_PORT"] ?? 4318);
    this.actualPort = this.port;
    this.socketPath = options.socketPath ?? NodePath.join(this.runtime.dataDir, "d.sock");
    this.uiToken =
      options.uiToken !== undefined && options.uiToken.trim().length > 0
        ? options.uiToken.trim()
        : NodeCrypto.randomBytes(32).toString("hex");

    this.httpServer = NodeHttp.createServer((req, res) => {
      void this.handleUiHttp(req, res);
    });
    this.unixServer = NodeHttp.createServer((req, res) => {
      void this.handleLocalSocket(req, res);
    });

    this.runtime.subscribe((revision) => {
      const frame = `data: ${JSON.stringify({ revision })}\n\n`;
      for (const client of this.sseClients) {
        client.write(frame);
      }
    });
  }

  private verifyUiRequestBoundary(
    req: NodeHttp.IncomingMessage,
    res: NodeHttp.ServerResponse,
    requireJson: boolean,
    queryToken?: string,
  ): boolean {
    if (!isAllowedLoopbackHost(req.headers["host"], this.actualPort)) {
      sendJson(res, 403, { ok: false, error: "Forbidden Host header" });
      return false;
    }
    if (!isAllowedLoopbackOrigin(req.headers["origin"])) {
      sendJson(res, 403, { ok: false, error: "Forbidden Origin header" });
      return false;
    }
    if (requireJson) {
      const ct = String(req.headers["content-type"] ?? "").toLowerCase();
      if (!ct.startsWith("application/json")) {
        sendJson(res, 415, { ok: false, error: "Content-Type must be application/json" });
        return false;
      }
    }
    const headerToken = String(req.headers["x-airdust-ui-token"] ?? "");
    const presented = headerToken.length > 0 ? headerToken : (queryToken ?? "");
    if (!timingSafeTokenMatch(this.uiToken, presented)) {
      sendJson(res, 401, { ok: false, error: "Unauthorized UI request" });
      return false;
    }
    return true;
  }

  private async handleUiRpcRequest(
    req: NodeHttp.IncomingMessage,
    res: NodeHttp.ServerResponse,
  ): Promise<void> {
    if (!this.verifyUiRequestBoundary(req, res, true)) {
      return;
    }
    try {
      const body = await readJsonBody(req);
      const method = String(body["method"] ?? "");
      const params =
        typeof body["params"] === "object" && body["params"] !== null
          ? (body["params"] as Record<string, unknown>)
          : {};
      const result = await this.runtime.dispatchUiRpc(method, params);
      sendJson(res, 200, { ok: true, result, revision: this.runtime.store.revision });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : "RPC failed" });
    }
  }

  private async handleUiHttp(
    req: NodeHttp.IncomingMessage,
    res: NodeHttp.ServerResponse,
  ): Promise<void> {
    const parsedUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = parsedUrl.pathname;
    if (req.method === "GET" && pathname === "/api/health") {
      if (!isAllowedLoopbackHost(req.headers["host"], this.actualPort)) {
        sendJson(res, 403, { ok: false, error: "Forbidden Host header" });
        return;
      }
      sendJson(res, 200, {
        ok: true,
        version: this.runtime.daemonVersion,
        mode: this.runtime.mode,
        allowSend: this.runtime.store.allowSend,
        revision: this.runtime.store.revision,
      });
      return;
    }
    if (req.method === "GET" && pathname === "/api/events") {
      const qTok = parsedUrl.searchParams.get("uiToken") ?? undefined;
      if (!this.verifyUiRequestBoundary(req, res, false, qTok)) {
        return;
      }
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
        connection: "keep-alive",
      });
      res.write(`data: ${JSON.stringify({ revision: this.runtime.store.revision })}\n\n`);
      this.sseClients.add(res);
      req.on("close", () => this.sseClients.delete(res));
      return;
    }
    if (req.method === "POST" && pathname === "/api/rpc") {
      await this.handleUiRpcRequest(req, res);
      return;
    }
    sendJson(res, 404, { ok: false, error: "Not found" });
  }

  private async handleLocalCallRequest(
    req: NodeHttp.IncomingMessage,
    res: NodeHttp.ServerResponse,
  ): Promise<void> {
    try {
      const authHeader = String(req.headers["authorization"] ?? "");
      const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
      const body = await readJsonBody(req);
      const method = String(body["method"] ?? "");
      const params =
        typeof body["params"] === "object" && body["params"] !== null
          ? (body["params"] as Record<string, unknown>)
          : {};
      const outcome = this.runtime.dispatchLocalAgentCall(token, method, params);
      sendJson(res, outcome.ok ? 200 : 403, outcome);
    } catch (err) {
      sendJson(res, 400, {
        ok: false,
        error: err instanceof Error ? err.message : "Local call failed",
      });
    }
  }

  private async handleLocalSocket(
    req: NodeHttp.IncomingMessage,
    res: NodeHttp.ServerResponse,
  ): Promise<void> {
    if (req.headers["origin"] !== undefined) {
      sendJson(res, 403, {
        ok: false,
        error: "Browser Origin headers are forbidden on local socket",
      });
      return;
    }
    const url = req.url ?? "/";
    if (req.method === "GET" && url === "/local/health") {
      sendJson(res, 200, {
        ok: true,
        version: this.runtime.daemonVersion,
        mode: this.runtime.mode,
        allowSend: this.runtime.store.allowSend,
      });
      return;
    }
    if (req.method === "POST" && url === "/local/call") {
      await this.handleLocalCallRequest(req, res);
      return;
    }
    sendJson(res, 404, { ok: false, error: "Not found" });
  }

  async start(): Promise<{
    readonly port: number;
    readonly socketPath: string;
    readonly uiToken: string;
  }> {
    NodeFS.chmodSync(this.runtime.dataDir, 0o700);
    const uiTokenPath = NodePath.join(this.runtime.dataDir, "ui.token");
    NodeFS.writeFileSync(uiTokenPath, this.uiToken, { mode: 0o600 });
    NodeFS.chmodSync(uiTokenPath, 0o600);

    if (NodeFS.existsSync(this.socketPath)) {
      NodeFS.unlinkSync(this.socketPath);
    }
    await new Promise<void>((resolve, reject) => {
      this.httpServer.once("error", reject);
      this.httpServer.listen(this.port, "127.0.0.1", () => resolve());
    });
    const addr = this.httpServer.address();
    this.actualPort = typeof addr === "object" && addr !== null ? addr.port : this.port;

    const prevUmask = process.umask(0o077);
    try {
      await new Promise<void>((resolve, reject) => {
        this.unixServer.once("error", reject);
        this.unixServer.listen(this.socketPath, () => {
          NodeFS.chmodSync(this.socketPath, 0o600);
          resolve();
        });
      });
    } finally {
      process.umask(prevUmask);
    }
    return { port: this.actualPort, socketPath: this.socketPath, uiToken: this.uiToken };
  }

  async stop(): Promise<void> {
    for (const client of this.sseClients) {
      client.end();
    }
    this.sseClients.clear();
    await new Promise<void>((resolve) => this.httpServer.close(() => resolve()));
    await new Promise<void>((resolve) => this.unixServer.close(() => resolve()));
    if (NodeFS.existsSync(this.socketPath)) {
      NodeFS.unlinkSync(this.socketPath);
    }
    const uiTokenPath = NodePath.join(this.runtime.dataDir, "ui.token");
    if (NodeFS.existsSync(uiTokenPath)) {
      NodeFS.unlinkSync(uiTokenPath);
    }
    this.runtime.close();
  }
}
