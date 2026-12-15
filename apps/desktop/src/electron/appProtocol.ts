// @effect-diagnostics-next-line nodeBuiltinImport:off -- Resolves files inside the built web bundle.
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import * as Electron from "electron";

export const APP_SCHEME = "teamdust";
export const APP_URL = `${APP_SCHEME}://app/`;

export function contentSecurityPolicy(serverOrigin: string): string {
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https: http:",
    "font-src 'self' data:",
    `connect-src 'self' ws://127.0.0.1:* ${serverOrigin}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
  ].join("; ");
}

export function serverOriginOf(socketUrl: string): string {
  const url = new URL(socketUrl);
  url.protocol = url.protocol === "wss:" ? "https:" : "http:";
  return url.origin;
}

export function registerAppSchemePrivileges(): void {
  Electron.protocol.registerSchemesAsPrivileged([
    {
      scheme: APP_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true },
    },
  ]);
}

export function handleAppProtocol(webDirectory: string, serverOrigin: string): void {
  const root = NodePath.resolve(webDirectory);
  const policy = contentSecurityPolicy(serverOrigin);
  Electron.protocol.handle(APP_SCHEME, async (request) => {
    const pathname = decodeURIComponent(new URL(request.url).pathname);
    const requested = NodePath.resolve(root, `.${pathname}`);
    const insideRoot = requested === root || requested.startsWith(`${root}${NodePath.sep}`);
    if (!insideRoot) return new Response("Not found", { status: 404 });
    const filePath =
      NodePath.extname(requested) === "" ? NodePath.join(root, "index.html") : requested;
    const response = await Electron.net.fetch(NodeURL.pathToFileURL(filePath).toString());
    const headers = new Headers(response.headers);
    headers.set("Content-Security-Policy", policy);
    return new Response(response.body, { status: response.status, headers });
  });
}
