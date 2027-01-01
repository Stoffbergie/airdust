// @effect-diagnostics nodeBuiltinImport:off globalFetch:off
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import * as Electron from "electron";

import type { DaemonConnection } from "../daemon/DaemonConnection.ts";

const APP_SCHEME = "airdust";
export const APP_URL = `${APP_SCHEME}://app/`;

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-src 'self' about:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join("; ");

const FORWARDED_HEADERS = ["accept", "content-type", "range"];

/** Must run before `Electron.app.whenReady()`. */
export function registerAppSchemePrivileges(): void {
  Electron.protocol.registerSchemesAsPrivileged([
    {
      scheme: APP_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        codeCache: true,
        stream: true,
      },
    },
  ]);
}

function daemonUnavailable(): Response {
  const error = "Airdust’s background service is not responding";
  return Response.json({ ok: false, error, isKnown: true }, { status: 503 });
}

function forwardDaemonHeaders(request: Request, uiToken: string): Headers {
  const headers = new Headers();
  for (const name of FORWARDED_HEADERS) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  headers.set("x-airdust-ui-token", uiToken);
  return headers;
}

async function proxyDaemonApi(request: Request, connection: DaemonConnection): Promise<Response> {
  const daemon = await connection.reach();
  if (daemon === null) return daemonUnavailable();
  const incoming = new URL(request.url);
  if (incoming.pathname === "/api/confirm" || incoming.pathname.startsWith("/api/confirm/")) {
    return new Response(JSON.stringify({ ok: false, error: "Forbidden confirmation route" }), {
      status: 403,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  }
  const target = new URL(
    `${incoming.pathname}${incoming.search}`,
    `http://127.0.0.1:${daemon.port}`,
  );
  const headers = forwardDaemonHeaders(request, daemon.uiToken);

  const method = request.method.toUpperCase();
  const body = method === "GET" || method === "HEAD" ? undefined : await request.arrayBuffer();
  const upstream = await fetch(target.toString(), {
    method,
    headers,
    signal: request.signal,
    ...(body !== undefined ? { body } : {}),
  }).catch(() => null);
  if (request.signal.aborted) return new Response(null, { status: 499 });
  if (upstream === null || upstream.status === 401) void connection.recover();
  if (upstream === null) return daemonUnavailable();
  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: upstream.headers,
  });
}

async function serveStaticWebAsset(pathname: string, root: string): Promise<Response> {
  const decoded = decodeURIComponent(pathname);
  const requested = NodePath.resolve(root, `.${decoded}`);
  const insideRoot = requested === root || requested.startsWith(`${root}${NodePath.sep}`);
  if (!insideRoot) {
    return new Response("Not found", { status: 404 });
  }
  const filePath =
    NodePath.extname(requested) === "" ? NodePath.join(root, "index.html") : requested;
  const response = await Electron.net.fetch(NodeURL.pathToFileURL(filePath).toString());
  const headers = new Headers(response.headers);
  headers.set("Content-Security-Policy", CONTENT_SECURITY_POLICY);
  return new Response(response.body, { status: response.status, headers });
}

/**
 * Serves the bundled web UI over `airdust://app/` and proxies `/api/*` directly to loopback
 * `airdustd` while injecting `x-airdust-ui-token` strictly inside the Electron main process.
 */
export function handleAppProtocol(webDirectory: string, connection: DaemonConnection): void {
  const root = NodePath.resolve(webDirectory);
  Electron.protocol.handle(APP_SCHEME, async (request) => {
    const parsed = new URL(request.url);
    if (parsed.pathname.startsWith("/api/")) {
      return proxyDaemonApi(request, connection);
    }
    return serveStaticWebAsset(parsed.pathname, root);
  });
}
