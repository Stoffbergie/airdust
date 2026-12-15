import { makeSocketUrl, TOKEN_QUERY_PARAM } from "@teamdust/shared/connectionUrl";

const TOKEN_STORAGE_KEY = "teamdust:token";

function takeTokenFromLocation(): string | null {
  const hash = new URLSearchParams(window.location.hash.slice(1));
  const token = hash.get(TOKEN_QUERY_PARAM);
  if (token === null) return null;
  hash.delete(TOKEN_QUERY_PARAM);
  const remaining = hash.toString();
  const url = `${window.location.pathname}${window.location.search}${remaining === "" ? "" : `#${remaining}`}`;
  window.history.replaceState(window.history.state, "", url);
  return token;
}

function readStoredToken(): string | null {
  try {
    return window.sessionStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

function storeToken(token: string): void {
  try {
    window.sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
  } catch {}
}

/** Resolves the WebSocket RPC URL from desktop preload or the dev link URL fragment. */
export function resolveSocketUrl(): string | null {
  const desktop = window.teamdustDesktop;
  if (desktop !== undefined) return desktop.getServerConnection()?.socketUrl ?? null;
  const token = takeTokenFromLocation() ?? readStoredToken();
  if (token === null) return null;
  storeToken(token);
  return makeSocketUrl(window.location.origin, token);
}
