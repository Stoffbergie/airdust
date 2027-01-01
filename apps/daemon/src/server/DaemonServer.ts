// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";

import {
  ConfirmationGate,
  evaluateConfirmationRequirement,
} from "../modules/agents/confirmationGate.ts";
import { extractParams, handleConfirmHttpRequest } from "../modules/agents/confirmationHttp.ts";
import { findAppFilesAt, findCalls } from "../modules/appModules.ts";
import { receiveOutgoingFile } from "../modules/files/outgoingFileHttp.ts";
import { endChatFiles, findFileRoute } from "../modules/files/storedFileHttp.ts";
import { DaemonRuntime, type DaemonRuntimeOptions } from "./DaemonRuntime.ts";
import {
  closeHttpServer,
  isAllowedLoopbackHost,
  isAllowedLoopbackOrigin,
  parseRequestUrl,
  readJsonBody,
  sendJson,
  sendWindowAnswer,
  timingSafeTokenMatch,
  sendFailure,
} from "./httpHelpers.ts";
import { acquireDaemonInstanceLock, daemonLockPath } from "./instanceLock.ts";
import { handleLocalSocketRequest } from "./localSocketHttp.ts";
import { chooseToken, prepareDataDir, writeTokenFile } from "./prepareDataDir.ts";
import { WindowEventStream } from "./WindowEventStream.ts";

const IDLE_CONNECTION_TIMEOUT_MS = 120_000;

/** The most a window can send at once, such as a long note with everything in it. */
const MAX_WINDOW_BODY_BYTES = 8 * 1024 * 1024;

/**
 * Options for starting the dual-transport `airdustd` server (loopback HTTP/SSE + `0700` Unix
 * socket).
 */
export interface DaemonServerOptions extends Omit<DaemonRuntimeOptions, "dataDir"> {
  readonly dataDir?: string | undefined;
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
  private readonly windowEvents = new WindowEventStream();
  private readonly confirmationGate = new ConfirmationGate();
  private readonly lockPath: string;
  private readonly onShutdownRequest: (() => void) | undefined;

  constructor(options: DaemonServerOptions = {}) {
    const dataDir = prepareDataDir(options.dataDir);
    this.lockPath = daemonLockPath(dataDir);
    acquireDaemonInstanceLock(this.lockPath);
    this.runtime = new DaemonRuntime({
      ...options,
      dataDir,
      isWindowOpen: () => this.windowEvents.hasWindow(),
    });
    this.port = options.port ?? Number(process.env["AIRDUST_PORT"] ?? 4318);
    this.actualPort = this.port;
    this.socketPath = options.socketPath ?? NodePath.join(this.runtime.dataDir, "d.sock");
    this.onShutdownRequest = options.onShutdownRequest;
    this.uiToken = chooseToken(options.uiToken);
    this.confirmToken = chooseToken(options.confirmToken);
    this.requireHostConfirmation =
      options.requireHostConfirmation ?? process.env["AIRDUST_REQUIRE_CONFIRMATION"] === "1";

    this.httpServer = NodeHttp.createServer((req, res) => {
      void this.handleUiHttp(req, res);
    });
    this.httpServer.keepAliveTimeout = IDLE_CONNECTION_TIMEOUT_MS;
    this.unixServer = NodeHttp.createServer((req, res) => {
      void handleLocalSocketRequest(this.runtime, req, res);
    });

    this.runtime.subscribe((revision) => this.windowEvents.sendRevision(revision));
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
      const body = await readJsonBody(req, MAX_WINDOW_BODY_BYTES);
      const method = String(body["method"] ?? "");
      const params = extractParams(body);
      if (this.requireHostConfirmation) {
        const reqConfirm = evaluateConfirmationRequirement(this.runtime, method, params);
        if (reqConfirm.required) {
          sendJson(res, 403, {
            ok: false,
            error: "Touch ID or password confirmation required",
            code: "CONFIRMATION_REQUIRED",
            isKnown: true,
          });
          return;
        }
      }
      const result = await this.runtime.dispatchUiRpc(method, params);
      const revision = this.runtime.revisionForWindow();
      sendWindowAnswer(res, { result, revision, heldTag: body["heldTag"] });
    } catch (err) {
      sendFailure(res, err, "RPC failed");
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
      ...this.runtime.store.safety,
      requireHostConfirmation: this.requireHostConfirmation,
      revision: this.runtime.revisionForWindow(),
    });
  }

  private handleUiStreamRequest(
    req: NodeHttp.IncomingMessage,
    res: NodeHttp.ServerResponse,
    parsedUrl: URL,
  ): void {
    const qTok = parsedUrl.searchParams.get("uiToken") ?? undefined;
    if (!this.verifyUiRequestBoundary(req, res, false, qTok)) return;
    const callId = parsedUrl.searchParams.get("callId");
    if (callId !== null) {
      findCalls()?.open(req, res, callId);
      return;
    }
    this.windowEvents.add(req, res, this.runtime.revisionForWindow());
    this.runtime.noteWindowOpened();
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
      this.handleUiStreamRequest(req, res, parsedUrl);
      return true;
    }
    const serveFile = findFileRoute(pathname);
    if (serveFile === undefined) return false;
    if (this.verifyUiRequestBoundary(req, res, false)) {
      serveFile(this.runtime, parsedUrl, res, req);
    }
    return true;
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
    if (req.method === "POST" && (await this.handleUiPostRequest(req, res, parsedUrl))) return;
    sendJson(res, 404, { ok: false, error: "Not found" });
  }

  private async handleUiPostRequest(
    req: NodeHttp.IncomingMessage,
    res: NodeHttp.ServerResponse,
    parsedUrl: URL,
  ): Promise<boolean> {
    const { pathname } = parsedUrl;
    if (pathname === "/api/rpc") {
      await this.handleUiRpcRequest(req, res);
      return true;
    }
    const confirmArgs = {
      actualPort: this.actualPort,
      confirmToken: this.confirmToken,
      runtime: this.runtime,
      gate: this.confirmationGate,
    };
    if (await handleConfirmHttpRequest(confirmArgs, req, res, pathname)) return true;
    if (pathname === "/api/outgoing-files") {
      if (!this.verifyUiRequestBoundary(req, res, false)) return true;
      await receiveOutgoingFile(this.runtime.dataDir, req, res, parsedUrl);
      return true;
    }
    const appFiles = findAppFilesAt(pathname);
    if (appFiles !== undefined) {
      if (!this.verifyUiRequestBoundary(req, res, false)) return true;
      await appFiles.receive(this.runtime.dataDir, req, res, parsedUrl);
      return true;
    }
    if (pathname === "/api/shutdown") {
      if (!this.verifyUiRequestBoundary(req, res, false)) return true;
      sendJson(res, 200, { ok: true });
      setImmediate(this.onShutdownRequest ?? (() => void this.stop()));
      return true;
    }
    return false;
  }

  async start(): Promise<{
    readonly port: number;
    readonly socketPath: string;
    readonly uiToken: string;
    readonly confirmToken: string;
  }> {
    writeTokenFile(this.runtime.dataDir, "ui.token", this.uiToken);
    writeTokenFile(this.runtime.dataDir, "confirm.token", this.confirmToken);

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
    this.windowEvents.start();
    this.runtime.startLiveSync();
    return {
      port: this.actualPort,
      socketPath: this.socketPath,
      uiToken: this.uiToken,
      confirmToken: this.confirmToken,
    };
  }

  async stop(): Promise<void> {
    await findCalls()?.stop();
    await this.runtime.sayGoodbye();
    this.runtime.stopLiveSync();
    this.windowEvents.stop();
    endChatFiles();
    for (const endWait of this.runtime.agentNews.openWaits) endWait();
    await closeHttpServer(this.httpServer);
    await closeHttpServer(this.unixServer);
    await this.runtime.finishReading();
    this.runtime.close();
    for (const file of [
      this.socketPath,
      NodePath.join(this.runtime.dataDir, "ui.token"),
      NodePath.join(this.runtime.dataDir, "confirm.token"),
      this.lockPath,
    ]) {
      NodeFS.rmSync(file, { force: true });
    }
  }
}
