// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";

import { serveAttachmentHttpRequest } from "./attachmentHttp.ts";
import { ConfirmationGate, evaluateConfirmationRequirement } from "./confirmationGate.ts";
import { handleConfirmHttpRequest } from "./confirmationHttp.ts";
import { DaemonRuntime, type DaemonRuntimeOptions } from "./DaemonRuntime.ts";
import {
  isAllowedLoopbackHost,
  isAllowedLoopbackOrigin,
  parseRequestUrl,
  readJsonBody,
  sendJson,
  timingSafeTokenMatch,
} from "./httpHelpers.ts";
import { acquireDaemonInstanceLock } from "./instanceLock.ts";
import { handleLocalSocketRequest } from "./localSocketHttp.ts";
import { serveSenderIconHttpRequest } from "./senderIconHttp.ts";

/**
 * Options for starting the dual-transport `airdustd` server (loopback HTTP/SSE + `0700` Unix
 * socket).
 */
export interface DaemonServerOptions extends DaemonRuntimeOptions {
  readonly port?: number | undefined;
  readonly socketPath?: string | undefined;
  readonly uiToken?: string | undefined;
  readonly confirmToken?: string | undefined;
  readonly requireHostConfirmation?: boolean | undefined;
  readonly onShutdownRequest?: (() => void) | undefined;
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
  readonly confirmToken: string;
  readonly requireHostConfirmation: boolean;
  private actualPort: number;
  private readonly httpServer: NodeHttp.Server;
  private readonly unixServer: NodeHttp.Server;
  private readonly sseClients = new Set<NodeHttp.ServerResponse>();
  private readonly confirmationGate = new ConfirmationGate();
  private readonly lockPath: string;
  private readonly onShutdownRequest: (() => void) | undefined;
  private ownsLock = false;

  constructor(options: DaemonServerOptions = {}) {
    this.runtime = new DaemonRuntime(options);
    this.port = options.port ?? Number(process.env["AIRDUST_PORT"] ?? 4318);
    this.actualPort = this.port;
    this.socketPath = options.socketPath ?? NodePath.join(this.runtime.dataDir, "d.sock");
    this.lockPath = NodePath.join(this.runtime.dataDir, "daemon.lock");
    this.onShutdownRequest = options.onShutdownRequest;
    this.uiToken =
      options.uiToken !== undefined && options.uiToken.trim().length > 0
        ? options.uiToken.trim()
        : NodeCrypto.randomBytes(32).toString("hex");
    this.confirmToken =
      options.confirmToken !== undefined && options.confirmToken.trim().length > 0
        ? options.confirmToken.trim()
        : NodeCrypto.randomBytes(32).toString("hex");
    this.requireHostConfirmation =
      options.requireHostConfirmation ?? process.env["AIRDUST_REQUIRE_CONFIRMATION"] === "1";

    this.httpServer = NodeHttp.createServer((req, res) => {
      void this.handleUiHttp(req, res);
    });
    this.unixServer = NodeHttp.createServer((req, res) => {
      void handleLocalSocketRequest(this.runtime, req, res);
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
        typeof body["params"] === "object" &&
        body["params"] !== null &&
        !Array.isArray(body["params"])
          ? (body["params"] as Record<string, unknown>)
          : {};
      if (this.requireHostConfirmation) {
        const reqConfirm = evaluateConfirmationRequirement(
          this.runtime.store,
          this.runtime.mode,
          method,
          params,
        );
        if (reqConfirm.required) {
          sendJson(res, 403, {
            ok: false,
            error: "Touch ID confirmation required",
            code: "CONFIRMATION_REQUIRED",
          });
          return;
        }
      }
      const result = await this.runtime.dispatchUiRpc(method, params);
      sendJson(res, 200, { ok: true, result, revision: this.runtime.revisionForWindow() });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : "RPC failed" });
    }
  }

  private handleUiHealthRequest(req: NodeHttp.IncomingMessage, res: NodeHttp.ServerResponse): void {
    if (!isAllowedLoopbackHost(req.headers["host"], this.actualPort)) {
      sendJson(res, 403, { ok: false, error: "Forbidden Host header" });
      return;
    }
    sendJson(res, 200, {
      ok: true,
      version: this.runtime.daemonVersion,
      buildId: process.env["AIRDUST_DAEMON_BUILD_ID"] ?? "",
      mode: this.runtime.mode,
      allowSend: this.runtime.store.allowSend,
      allowWriteback: this.runtime.store.allowWriteback,
      requireHostConfirmation: this.requireHostConfirmation,
      revision: this.runtime.revisionForWindow(),
    });
  }

  private handleUiEventsRequest(
    req: NodeHttp.IncomingMessage,
    res: NodeHttp.ServerResponse,
    parsedUrl: URL,
  ): void {
    const qTok = parsedUrl.searchParams.get("uiToken") ?? undefined;
    if (!this.verifyUiRequestBoundary(req, res, false, qTok)) return;
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });
    res.write(`data: ${JSON.stringify({ revision: this.runtime.revisionForWindow() })}\n\n`);
    this.sseClients.add(res);
    req.on("close", () => this.sseClients.delete(res));
  }

  private handleUiGetRequest(
    req: NodeHttp.IncomingMessage,
    res: NodeHttp.ServerResponse,
    parsedUrl: URL,
  ): boolean {
    const { pathname } = parsedUrl;
    if (pathname === "/api/health") {
      this.handleUiHealthRequest(req, res);
      return true;
    }
    if (pathname === "/api/events") {
      this.handleUiEventsRequest(req, res, parsedUrl);
      return true;
    }
    if (pathname.startsWith("/api/attachments/")) {
      if (this.verifyUiRequestBoundary(req, res, false)) {
        serveAttachmentHttpRequest(this.runtime.store, parsedUrl, res);
      }
      return true;
    }
    if (pathname === "/api/sender-icon") {
      if (this.verifyUiRequestBoundary(req, res, false)) {
        void serveSenderIconHttpRequest(parsedUrl, res);
      }
      return true;
    }
    return false;
  }

  private async handleUiHttp(
    req: NodeHttp.IncomingMessage,
    res: NodeHttp.ServerResponse,
  ): Promise<void> {
    const parsedUrl = parseRequestUrl(req);
    if (parsedUrl === null) {
      sendJson(res, 400, { ok: false, error: "Malformed request address" });
      return;
    }
    if (req.method === "GET" && this.handleUiGetRequest(req, res, parsedUrl)) return;
    if (req.method === "POST" && parsedUrl.pathname === "/api/rpc") {
      await this.handleUiRpcRequest(req, res);
      return;
    }
    const confirmArgs = {
      actualPort: this.actualPort,
      confirmToken: this.confirmToken,
      runtime: this.runtime,
      gate: this.confirmationGate,
    };
    if (
      req.method === "POST" &&
      (await handleConfirmHttpRequest(confirmArgs, req, res, parsedUrl.pathname))
    ) {
      return;
    }
    if (req.method === "POST" && parsedUrl.pathname === "/api/shutdown") {
      if (!this.verifyUiRequestBoundary(req, res, false)) return;
      sendJson(res, 200, { ok: true });
      setImmediate(this.onShutdownRequest ?? (() => void this.stop()));
      return;
    }
    sendJson(res, 404, { ok: false, error: "Not found" });
  }

  async start(): Promise<{
    readonly port: number;
    readonly socketPath: string;
    readonly uiToken: string;
    readonly confirmToken: string;
  }> {
    NodeFS.chmodSync(this.runtime.dataDir, 0o700);
    acquireDaemonInstanceLock(this.lockPath);
    this.ownsLock = true;
    const uiTokenPath = NodePath.join(this.runtime.dataDir, "ui.token");
    NodeFS.writeFileSync(uiTokenPath, this.uiToken, { mode: 0o600 });
    NodeFS.chmodSync(uiTokenPath, 0o600);
    const confirmTokenPath = NodePath.join(this.runtime.dataDir, "confirm.token");
    NodeFS.writeFileSync(confirmTokenPath, this.confirmToken, { mode: 0o600 });
    NodeFS.chmodSync(confirmTokenPath, 0o600);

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
    this.runtime.startLiveSync();
    return {
      port: this.actualPort,
      socketPath: this.socketPath,
      uiToken: this.uiToken,
      confirmToken: this.confirmToken,
    };
  }

  async stop(): Promise<void> {
    this.runtime.stopLiveSync();
    for (const client of this.sseClients) {
      client.end();
    }
    this.sseClients.clear();
    await new Promise<void>((resolve) => this.httpServer.close(() => resolve()));
    await new Promise<void>((resolve) => this.unixServer.close(() => resolve()));
    this.runtime.close();
    if (this.ownsLock) {
      for (const file of [
        this.socketPath,
        NodePath.join(this.runtime.dataDir, "ui.token"),
        NodePath.join(this.runtime.dataDir, "confirm.token"),
        this.lockPath,
      ]) {
        NodeFS.rmSync(file, { force: true });
      }
      this.ownsLock = false;
    }
  }
}
