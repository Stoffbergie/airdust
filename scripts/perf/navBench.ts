// @effect-diagnostics nodeBuiltinImport:off globalFetch:off globalTimers:off globalDate:off -- Drives the built Teamdust server and web app in headless Chrome to measure UI speed, local API latency, idle CPU, and runtime correctness.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFs from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";

import {
  median,
  percentile,
  roundMetric,
  type MetricCheck,
  type MetricSample,
  type SuiteOutput,
} from "./types.ts";

const START_TIMEOUT_MS = 20_000;
const CDP_CALL_TIMEOUT_MS = 15_000;
const IDLE_WINDOW_MS = 2_000;

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
  ".map": "application/json; charset=utf-8",
};

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = NodeNet.createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        server.close(() => reject(new Error("Could not allocate a loopback port.")));
        return;
      }
      const { port } = address;
      server.close(() => resolve(port));
    });
    server.on("error", reject);
  });
}

async function waitForHttpOk(url: string, deadline: number): Promise<void> {
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 80));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

function findInDirectory(root: string, filename: string): string | null {
  if (!NodeFs.existsSync(root)) return null;
  for (const entry of NodeFs.readdirSync(root, { withFileTypes: true })) {
    const full = NodePath.join(root, entry.name);
    if (entry.isFile() && entry.name === filename) return full;
    if (entry.isDirectory()) {
      const nested = findInDirectory(full, filename);
      if (nested !== null) return nested;
    }
  }
  return null;
}

function findChromeBinary(): string {
  const fromEnv = process.env.CHROME_PATH;
  if (fromEnv !== undefined && fromEnv !== "" && NodeFs.existsSync(fromEnv)) return fromEnv;

  for (const cacheDir of [
    NodePath.join(NodeOs.homedir(), ".t3/tools/chrome-headless-shell"),
    NodePath.join(NodeOs.homedir(), ".cache/ms-playwright"),
    NodePath.join(NodeOs.homedir(), "Library/Caches/ms-playwright"),
  ]) {
    const found = findInDirectory(cacheDir, "chrome-headless-shell");
    if (found !== null) return found;
  }

  for (const systemPath of [
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ]) {
    if (NodeFs.existsSync(systemPath)) return systemPath;
  }

  throw new Error("No headless Chromium binary found. Set CHROME_PATH to a Chromium executable.");
}

function processCpuMillis(pid: number): number | null {
  if (process.platform === "linux") {
    try {
      const stat = NodeFs.readFileSync(`/proc/${pid}/stat`, "utf8");
      const closeParen = stat.lastIndexOf(")");
      if (closeParen === -1) return null;
      const fields = stat.slice(closeParen + 2).split(" ");
      const utime = Number(fields[11] ?? 0);
      const stime = Number(fields[12] ?? 0);
      return ((utime + stime) / 100) * 1000;
    } catch {
      return null;
    }
  }
  const result = NodeChildProcess.spawnSync("ps", ["-p", String(pid), "-o", "time="], {
    encoding: "utf8",
  });
  if (result.status !== 0) return null;
  const match = /(\d+):(\d+(?:\.\d+)?)/.exec(result.stdout.trim());
  if (match === null) return null;
  return (Number(match[1]) * 60 + Number(match[2])) * 1000;
}

function stopGroup(child: NodeChildProcess.ChildProcess | undefined): void {
  const pid = child?.pid;
  if (pid === undefined) return;
  try {
    process.kill(-pid, "SIGTERM");
  } catch {}
}

function loadStaticAssets(
  webDistDir: string,
): ReadonlyMap<string, { readonly contentType: string; readonly body: Buffer }> {
  const assets = new Map<string, { readonly contentType: string; readonly body: Buffer }>();
  const walk = (dir: string, prefix: string): void => {
    for (const entry of NodeFs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = NodePath.join(dir, entry.name);
      const routePath = `${prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        walk(fullPath, routePath);
      } else if (entry.isFile()) {
        const ext = NodePath.extname(entry.name);
        assets.set(routePath, {
          contentType: CONTENT_TYPES[ext] ?? "application/octet-stream",
          body: NodeFs.readFileSync(fullPath),
        });
      }
    }
  };
  walk(webDistDir, "");
  return assets;
}

function startStaticWebProxy(
  webDistDir: string,
  serverPort: number,
  webPort: number,
): Promise<NodeHttp.Server> {
  const assets = loadStaticAssets(webDistDir);
  const indexAsset = assets.get("/index.html");
  if (indexAsset === undefined) {
    return Promise.reject(new Error(`Missing index.html in ${webDistDir}`));
  }

  return new Promise((resolve, reject) => {
    const server = NodeHttp.createServer((req, res) => {
      const urlPath = (req.url ?? "/").split("?")[0] ?? "/";
      if (urlPath === "/health") {
        fetch(`http://127.0.0.1:${serverPort}/health`)
          .then(async (upstream) => {
            res.writeHead(upstream.status, {
              "Content-Type": upstream.headers.get("content-type") ?? "application/json",
            });
            res.end(await upstream.text());
          })
          .catch(() => {
            res.writeHead(502);
            res.end("Bad gateway");
          });
        return;
      }

      const asset = assets.get(urlPath) ?? indexAsset;
      res.writeHead(200, { "Content-Type": asset.contentType });
      res.end(asset.body);
    });

    server.on("upgrade", (req, clientSocket, head) => {
      const upstream = NodeNet.connect(serverPort, "127.0.0.1", () => {
        const rawHeaders: Array<string> = [`${req.method ?? "GET"} ${req.url ?? "/ws"} HTTP/1.1`];
        for (let idx = 0; idx < req.rawHeaders.length; idx += 2) {
          const name = req.rawHeaders[idx];
          const value = req.rawHeaders[idx + 1] ?? "";
          if (name !== undefined) rawHeaders.push(`${name}: ${value}`);
        }
        upstream.write(`${rawHeaders.join("\r\n")}\r\n\r\n`);
        if (head.length > 0) upstream.write(head);
        upstream.pipe(clientSocket);
        clientSocket.pipe(upstream);
      });
      upstream.on("error", () => clientSocket.destroy());
      clientSocket.on("error", () => upstream.destroy());
    });

    server.on("error", reject);
    server.listen(webPort, "127.0.0.1", () => resolve(server));
  });
}

interface CdpClient {
  readonly send: (
    method: string,
    params?: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>;
  readonly pageErrors: ReadonlyArray<string>;
  readonly close: () => void;
}

async function connectCdp(chrome: NodeChildProcess.ChildProcess): Promise<CdpClient> {
  const wsUrl = await new Promise<string>((resolve, reject) => {
    let buffer = "";
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      chrome.stderr?.off("data", onData);
      chrome.stdout?.off("data", onData);
      chrome.off("exit", onExit);
    };
    const finishResolve = (url: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(url);
    };
    const finishReject = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString();
      const match = /DevTools listening on (ws:\/\/\S+)/.exec(buffer);
      if (match?.[1] !== undefined) finishResolve(match[1]);
    };
    const onExit = (code: number | null) => {
      finishReject(new Error(`Headless Chrome exited (${String(code)})`));
    };
    const timer = setTimeout(() => {
      finishReject(
        new Error(`Timed out after ${START_TIMEOUT_MS}ms waiting for Chrome DevTools URL`),
      );
    }, START_TIMEOUT_MS);
    chrome.stderr?.on("data", onData);
    chrome.stdout?.on("data", onData);
    chrome.once("exit", onExit);
  });

  const listUrl = wsUrl
    .replace("ws://", "http://")
    .replace(/\/devtools\/browser\/.*/, "/json/list");
  const targetsResponse = await fetch(listUrl, {
    signal: AbortSignal.timeout(CDP_CALL_TIMEOUT_MS),
  });
  const targets = (await targetsResponse.json()) as ReadonlyArray<{
    readonly type: string;
    readonly webSocketDebuggerUrl: string;
  }>;
  const pageTarget = targets.find((target) => target.type === "page");
  if (pageTarget === undefined) throw new Error("No page target found in headless Chrome.");

  const socket = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error(`Timed out after ${START_TIMEOUT_MS}ms opening CDP WebSocket`));
    }, START_TIMEOUT_MS);
    socket.addEventListener(
      "open",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
    socket.addEventListener(
      "error",
      () => {
        clearTimeout(timer);
        reject(new Error("CDP WebSocket failed"));
      },
      { once: true },
    );
  });

  let nextId = 1;
  let closed = false;
  const pageErrors: Array<string> = [];
  const pending = new Map<
    number,
    {
      readonly resolve: (value: Record<string, unknown>) => void;
      readonly reject: (error: Error) => void;
      readonly timer: ReturnType<typeof setTimeout>;
    }
  >();

  const rejectAllPending = (reason: string) => {
    closed = true;
    for (const [id, entry] of pending) {
      clearTimeout(entry.timer);
      pending.delete(id);
      entry.reject(new Error(reason));
    }
  };

  socket.addEventListener("close", () => rejectAllPending("CDP WebSocket closed"));
  socket.addEventListener("error", () => rejectAllPending("CDP WebSocket error"));

  socket.addEventListener("message", (event) => {
    const payload = JSON.parse(String(event.data)) as {
      readonly id?: number;
      readonly method?: string;
      readonly params?: Record<string, unknown>;
      readonly result?: Record<string, unknown>;
      readonly error?: { readonly message: string };
    };
    if (payload.method === "Runtime.exceptionThrown") {
      pageErrors.push(JSON.stringify(payload.params ?? {}));
      return;
    }
    if (payload.id === undefined) return;
    const entry = pending.get(payload.id);
    if (entry === undefined) return;
    clearTimeout(entry.timer);
    pending.delete(payload.id);
    if (payload.error !== undefined) entry.reject(new Error(payload.error.message));
    else entry.resolve(payload.result ?? {});
  });

  return {
    send: (method, params = {}) =>
      new Promise((resolve, reject) => {
        if (closed || socket.readyState !== WebSocket.OPEN) {
          reject(new Error(`CDP socket is not open for ${method}`));
          return;
        }
        const id = nextId;
        nextId += 1;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`CDP request ${method} timed out after ${CDP_CALL_TIMEOUT_MS}ms`));
        }, CDP_CALL_TIMEOUT_MS);
        pending.set(id, { resolve, reject, timer });
        socket.send(JSON.stringify({ id, method, params }));
      }),
    pageErrors,
    close: () => {
      rejectAllPending("CDP client closed");
      socket.close();
    },
  };
}

async function evaluate<T>(cdp: CdpClient, expression: string): Promise<T> {
  const response = await cdp.send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  const result = response.result as { readonly value?: T } | undefined;
  return result?.value as T;
}

async function waitForDom(cdp: CdpClient, predicate: string, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const matched = await evaluate<boolean>(cdp, `Boolean(${predicate})`);
    if (matched) return;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error(`Timed out waiting for DOM predicate: ${predicate}`);
}

function seedLocalConnection(dataDir: string, accessToken: string): void {
  NodeFs.mkdirSync(dataDir, { recursive: true });
  const tokenHash = NodeCrypto.createHash("sha256").update(accessToken, "utf8").digest("hex");
  const records = [
    {
      id: "conn_perf_bench",
      name: "Perf Bench",
      tokenHash,
      groups: ["read", "organise", "send", "calendar", "presence"],
      createdAt: new Date().toISOString(),
      lastUsedAt: null,
    },
  ];
  NodeFs.writeFileSync(
    NodePath.join(dataDir, "local-connections.json"),
    `${JSON.stringify(records, null, 2)}\n`,
    { mode: 0o600 },
  );
}

/**
 * Benchmarks live Teamdust UI rendering, keyboard navigation, FTS5 search, local API latency, and
 * idle CPU.
 */
export async function runNavSuite(repoRoot: string): Promise<SuiteOutput> {
  const startedAt = performance.now();
  const serverEntry = NodePath.join(repoRoot, "apps/server/dist/bin.mjs");
  const webDistDir = NodePath.join(repoRoot, "apps/web/dist");
  if (
    !NodeFs.existsSync(serverEntry) ||
    !NodeFs.existsSync(NodePath.join(webDistDir, "index.html"))
  ) {
    throw new Error('Missing built server or web dist artifacts. Run "pnpm build" first.');
  }

  const chromeBin = findChromeBinary();
  const tempHome = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "teamdust-perf-nav-"));
  const dataDir = NodePath.join(tempHome, "data");
  const serverPort = await freePort();
  const webPort = await freePort();
  const webToken = NodeCrypto.randomBytes(24).toString("base64url");
  const accessToken = `tdc_${NodeCrypto.randomBytes(24).toString("base64url")}`;
  seedLocalConnection(dataDir, accessToken);

  let serverProc: NodeChildProcess.ChildProcess | undefined;
  let chromeProc: NodeChildProcess.ChildProcess | undefined;
  let webServer: NodeHttp.Server | undefined;
  let cdp: CdpClient | undefined;

  try {
    const serverLogPath = NodePath.join(tempHome, "server.log");
    const serverLogFd = NodeFs.openSync(serverLogPath, "a");
    try {
      serverProc = NodeChildProcess.spawn(process.execPath, [serverEntry], {
        cwd: repoRoot,
        env: {
          ...process.env,
          HOME: tempHome,
          TEAMDUST_MODE: "fake",
          TEAMDUST_PORT: String(serverPort),
          TEAMDUST_TOKEN: webToken,
          TEAMDUST_DATA_DIR: dataDir,
        },
        stdio: ["ignore", serverLogFd, serverLogFd],
        detached: true,
      });
    } finally {
      NodeFs.closeSync(serverLogFd);
    }

    webServer = await startStaticWebProxy(webDistDir, serverPort, webPort);
    const deadline = Date.now() + START_TIMEOUT_MS;
    try {
      await waitForHttpOk(`http://127.0.0.1:${serverPort}/health`, deadline);
    } catch (error) {
      const logTail = NodeFs.existsSync(serverLogPath)
        ? NodeFs.readFileSync(serverLogPath, "utf8").trim().split("\n").slice(-20).join("\n")
        : "";
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(logTail.length > 0 ? `${detail}\nServer log:\n${logTail}` : detail, {
        cause: error,
      });
    }

    const chromeProfileDir = NodePath.join(tempHome, "chrome-profile");
    NodeFs.mkdirSync(chromeProfileDir, { recursive: true });
    chromeProc = NodeChildProcess.spawn(
      chromeBin,
      [
        "--headless",
        "--disable-gpu",
        "--no-sandbox",
        "--disable-dev-shm-usage",
        `--user-data-dir=${chromeProfileDir}`,
        "--window-size=1440,900",
        "--remote-debugging-port=0",
        "about:blank",
      ],
      {
        env: {
          ...process.env,
          HOME: tempHome,
        },
        stdio: ["ignore", "pipe", "pipe"],
        detached: true,
      },
    );

    cdp = await connectCdp(chromeProc);
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });

    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `(() => {
        const perf = { active: false, rafGaps: [], lastRaf: 0, wsSends: 0 };
        window.__tdPerf = perf;
        const origSend = WebSocket.prototype.send;
        WebSocket.prototype.send = function(...args) {
          if (perf.active) perf.wsSends += 1;
          return origSend.apply(this, args);
        };
        function tick(now) {
          if (perf.active && perf.lastRaf > 0) {
            perf.rafGaps.push(now - perf.lastRaf);
          }
          perf.lastRaf = now;
          requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
      })();`,
    });

    const navStarted = performance.now();
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${webPort}/#token=${webToken}` });
    await waitForDom(
      cdp,
      `document.querySelectorAll('[data-conversation-row]').length >= 3 && document.querySelectorAll('[data-message]').length >= 1`,
    );
    const firstRenderMs = performance.now() - navStarted;

    const initialTitle = await evaluate<string>(
      cdp,
      `document.querySelector('[data-conversation-row][aria-current="true"]')?.textContent?.trim() ?? ''`,
    );

    await evaluate<void>(
      cdp,
      `(() => {
        window.__tdPerf.rafGaps = [];
        window.__tdPerf.wsSends = 0;
        window.__tdPerf.lastRaf = performance.now();
        window.__tdPerf.active = true;
      })()`,
    );

    for (let step = 0; step < 6; step += 1) {
      const key = step < 4 ? "j" : "k";
      const code = step < 4 ? "KeyJ" : "KeyK";
      const keyCode = step < 4 ? 74 : 75;
      await cdp.send("Input.dispatchKeyEvent", {
        type: "keyDown",
        key,
        code,
        windowsVirtualKeyCode: keyCode,
      });
      await cdp.send("Input.dispatchKeyEvent", {
        type: "keyUp",
        key,
        code,
        windowsVirtualKeyCode: keyCode,
      });
      await new Promise((resolve) => setTimeout(resolve, 45));
    }

    const navStats = await evaluate<{
      readonly rafGaps: ReadonlyArray<number>;
      readonly wsSends: number;
      readonly afterTitle: string;
    }>(
      cdp,
      `(() => {
        window.__tdPerf.active = false;
        return {
          rafGaps: window.__tdPerf.rafGaps.slice(),
          wsSends: window.__tdPerf.wsSends,
          afterTitle: document.querySelector('[data-conversation-row][aria-current="true"]')?.textContent?.trim() ?? '',
        };
      })()`,
    );

    const searchStarted = performance.now();
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: "/",
      code: "Slash",
      windowsVirtualKeyCode: 191,
    });
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: "/",
      code: "Slash",
      windowsVirtualKeyCode: 191,
    });
    await waitForDom(cdp, `document.querySelector('input[type="search"]') !== null`);
    await cdp.send("Input.insertText", { text: "SQLite" });
    await waitForDom(cdp, `document.querySelectorAll('[data-search-hit]').length >= 1`);
    const searchUiMs = performance.now() - searchStarted;
    const searchHitCount = await evaluate<number>(
      cdp,
      `document.querySelectorAll('[data-search-hit]').length`,
    );

    const localOverviewSamples: Array<number> = [];
    let overviewAccounts = 0;
    for (let idx = 0; idx < 5; idx += 1) {
      const reqStart = performance.now();
      const res = await fetch(`http://127.0.0.1:${serverPort}/local/call`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ operation: "overview", arguments: {} }),
      });
      const body = (await res.json()) as { readonly accounts?: ReadonlyArray<unknown> };
      localOverviewSamples.push(performance.now() - reqStart);
      if (res.ok && Array.isArray(body.accounts)) {
        overviewAccounts = body.accounts.length;
      }
    }
    const localOverviewMs = median(localOverviewSamples);

    const unauthRes = await fetch(`http://127.0.0.1:${serverPort}/local/call`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ operation: "overview", arguments: {} }),
    });
    const crossTenantRes = await fetch(`http://127.0.0.1:${serverPort}/local/call`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        operation: "send",
        arguments: {
          tenantId: "tenant-acme",
          conversationId: "19:elena_dirk@unq.gbl.spaces",
          content: "blocked cross tenant",
        },
      }),
    });
    const originCallRes = await fetch(`http://127.0.0.1:${serverPort}/local/call`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://evil.example",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ operation: "overview", arguments: {} }),
    });
    const originMcpRes = await fetch(`http://127.0.0.1:${serverPort}/local/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://evil.example",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
    });
    const mcpRes = await fetch(`http://127.0.0.1:${serverPort}/local/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
    });
    const mcpBody = (await mcpRes.json()) as {
      readonly result?: { readonly serverInfo?: { readonly name?: string } };
    };

    const serverPid = serverProc.pid;
    const cpuBefore = serverPid !== undefined ? processCpuMillis(serverPid) : null;
    await new Promise((resolve) => setTimeout(resolve, IDLE_WINDOW_MS));
    const cpuAfter = serverPid !== undefined ? processCpuMillis(serverPid) : null;
    const cpuMeasured = cpuBefore !== null && cpuAfter !== null;
    const serverIdleCpu2sMs = cpuMeasured ? Math.max(0, cpuAfter - cpuBefore) : 0;

    const navP95RafMs = percentile(navStats.rafGaps, 0.95);
    const navFramesOver100Ms = navStats.rafGaps.filter((gap) => gap > 100).length;
    const localApiOk =
      unauthRes.status === 401 &&
      originCallRes.status === 403 &&
      originMcpRes.status === 403 &&
      overviewAccounts === 2 &&
      crossTenantRes.status === 403 &&
      mcpRes.ok &&
      mcpBody.result?.serverInfo?.name === "teamdust";

    const samples: ReadonlyArray<MetricSample> = [
      {
        id: "nav.firstRenderMs",
        group: "nav",
        value: roundMetric(firstRenderMs, "ms"),
        unit: "ms",
      },
      {
        id: "nav.navP95RafMs",
        group: "nav",
        value: roundMetric(navP95RafMs, "ms"),
        unit: "ms",
      },
      {
        id: "nav.navFramesOver100Ms",
        group: "nav",
        value: roundMetric(navFramesOver100Ms, "count"),
        unit: "count",
      },
      {
        id: "nav.navWsSends",
        group: "nav",
        value: roundMetric(navStats.wsSends, "count"),
        unit: "count",
      },
      {
        id: "nav.searchUiMs",
        group: "nav",
        value: roundMetric(searchUiMs, "ms"),
        unit: "ms",
      },
      {
        id: "nav.localOverviewMs",
        group: "nav",
        value: roundMetric(localOverviewMs, "ms"),
        unit: "ms",
      },
      {
        id: "nav.serverIdleCpu2sMs",
        group: "nav",
        value: roundMetric(serverIdleCpu2sMs, "ms"),
        unit: "ms",
      },
    ];

    const checks: ReadonlyArray<MetricCheck> = [
      {
        id: "nav.conversationSwitched",
        group: "nav",
        passed:
          initialTitle.length > 0 &&
          navStats.afterTitle.length > 0 &&
          initialTitle !== navStats.afterTitle,
        detail: `Switched selection from "${initialTitle.slice(0, 28)}" to "${navStats.afterTitle.slice(0, 28)}"`,
      },
      {
        id: "nav.searchFoundHits",
        group: "nav",
        passed: searchHitCount >= 1,
        detail: `FTS5 UI search for "SQLite" rendered ${searchHitCount} hits`,
      },
      {
        id: "nav.localAuthAndGuards",
        group: "nav",
        passed: localApiOk,
        detail: `unauth=${unauthRes.status}, originCall=${originCallRes.status}, originMcp=${originMcpRes.status}, accounts=${overviewAccounts}, crossTenant=${crossTenantRes.status}, mcp=${mcpBody.result?.serverInfo?.name ?? "missing"}`,
      },
      {
        id: "nav.serverCpuMeasured",
        group: "nav",
        passed: cpuMeasured,
        detail: cpuMeasured
          ? `Sampled server CPU over ${IDLE_WINDOW_MS}ms (${serverIdleCpu2sMs.toFixed(1)}ms)`
          : "Failed to read server CPU usage before or after idle window",
      },
      {
        id: "nav.zeroPageErrors",
        group: "nav",
        passed: cdp.pageErrors.length === 0,
        detail:
          cdp.pageErrors.length === 0
            ? "Zero uncaught browser runtime exceptions"
            : `${cdp.pageErrors.length} runtime exceptions: ${cdp.pageErrors[0]?.slice(0, 140) ?? ""}`,
      },
    ];

    return {
      samples,
      checks,
      durationMs: performance.now() - startedAt,
    };
  } finally {
    cdp?.close();
    stopGroup(chromeProc);
    stopGroup(serverProc);
    webServer?.close();
    NodeFs.rmSync(tempHome, { recursive: true, force: true });
  }
}
