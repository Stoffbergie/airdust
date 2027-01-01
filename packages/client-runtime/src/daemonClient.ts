// @effect-diagnostics globalFetch:off globalTimers:off
import { KnownFailure, readFailure } from "@airdust/shared/app/knownFailure";

/** Error message of every request the background service did not answer. */
export const DAEMON_UNREACHABLE_MESSAGE = "Airdust’s background service is not responding";
const EVENTS_RETRY_DELAY_MS = 1000;
const EVENTS_SILENCE_LIMIT_MS = 20_000;

/** Response envelope returned by `airdustd` `/api/rpc`. */
export interface DaemonRpcEnvelope<TResult> {
  readonly ok: boolean;
  readonly result?: TResult;
  readonly revision?: number;
  /** Names this answer, so it need not be sent again while it stays the same. */
  readonly tag?: string;
  /** The answer is still the one the request named with `heldTag`. */
  readonly isHeld?: boolean;
  readonly error?: string;
  /** The failure was foreseen, and `error` says what to do. */
  readonly isKnown?: boolean;
}

/** Health response returned by `airdustd` `/api/health`. */
export interface DaemonHealth {
  readonly ok: boolean;
  readonly version: string;
  readonly mode: "live" | "local-fixtures";
  readonly allowSend: boolean;
  readonly revision: number;
}

function resolveEmbeddedUiToken(): string | undefined {
  if (typeof window === "undefined") {
    return undefined;
  }
  const token = (window as { readonly __AIRDUST_UI_TOKEN__?: unknown }).__AIRDUST_UI_TOKEN__;
  return typeof token === "string" && token.length > 0 ? token : undefined;
}

const revisionListeners = new Set<(revision: number) => void>();

function reportRevision(revision: number | null | undefined): void {
  if (revision === null || revision === undefined) return;
  for (const listener of revisionListeners) listener(revision);
}

/** Reports the store revision of every RPC answer and pushed change until it is stopped. */
export function followDaemonRevisions(onRevision: (revision: number) => void): () => void {
  revisionListeners.add(onRevision);
  return () => {
    revisionListeners.delete(onRevision);
  };
}

interface HeldAnswer {
  readonly tag: string;
  readonly result: unknown;
}

const MAX_HELD_ANSWERS = 30;
/**
 * What an open window reads again at every change. Other answers are always new objects, because
 * some screens take a new object as the sign to read more.
 */
const HELD_METHODS = new Set([
  "chat.getStream",
  "chat.getThread",
  "chat.getDetails",
  "chat.getLinks",
  "chat.getFiles",
  "chat.getPerson",
  "calendar.listDays",
]);

/** The latest long answers by what was asked, the least recently used first. */
const heldAnswers = new Map<string, HeldAnswer>();

function holdAnswer(question: string, answer: HeldAnswer): void {
  heldAnswers.delete(question);
  heldAnswers.set(question, answer);
  for (const oldest of heldAnswers.keys()) {
    if (heldAnswers.size <= MAX_HELD_ANSWERS) return;
    heldAnswers.delete(oldest);
  }
}

/** Reads an answer, which is the very object of the last time while it stays the same. */
function readAnswer(
  question: string | undefined,
  held: HeldAnswer | undefined,
  payload: DaemonRpcEnvelope<unknown>,
): unknown {
  if (question === undefined) return payload.result;
  const answer =
    payload.tag === undefined ? undefined : { tag: payload.tag, result: payload.result };
  const latest = payload.isHeld === true ? held : answer;
  if (latest === undefined) {
    heldAnswers.delete(question);
    return payload.result;
  }
  holdAnswer(question, latest);
  return latest.result;
}

/** Invokes a typed RPC method and also returns the store revision its answer was read at. */
export async function callDaemonRpcAtRevision(
  method: string,
  params: Record<string, unknown> = {},
  baseUrl = "/api",
): Promise<{ readonly result: unknown; readonly revision: number }> {
  const token = resolveEmbeddedUiToken();
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token !== undefined) {
    headers["x-airdust-ui-token"] = token;
  }
  const question = HELD_METHODS.has(method) ? JSON.stringify([baseUrl, method, params]) : undefined;
  const held = question === undefined ? undefined : heldAnswers.get(question);
  const heldTag = question === undefined ? undefined : (held?.tag ?? "");
  const body = JSON.stringify({ method, params, heldTag });
  const request = { method: "POST", headers, body };
  const payload = await fetch(`${baseUrl}/rpc`, request)
    .then((response) => response.json() as Promise<DaemonRpcEnvelope<unknown>>)
    .catch(() => {
      throw new KnownFailure(DAEMON_UNREACHABLE_MESSAGE);
    });
  if (!payload.ok) throw readFailure(payload, `Daemon RPC ${method} failed`);
  reportRevision(payload.revision);
  return { result: readAnswer(question, held, payload), revision: payload.revision ?? 0 };
}

/** Invokes a typed RPC method against `airdustd` over `/api/rpc`. */
export async function callDaemonRpc<TResult>(
  method: string,
  params: Record<string, unknown> = {},
  baseUrl = "/api",
): Promise<TResult> {
  return (await callDaemonRpcAtRevision(method, params, baseUrl)).result as TResult;
}

/** Requests a file route of the daemon. That it cannot be reached is a failure Airdust foresaw. */
export async function fetchFromDaemon(path: string, request?: RequestInit): Promise<Response> {
  return fetch(path, request).catch(() => {
    throw new KnownFailure(DAEMON_UNREACHABLE_MESSAGE);
  });
}

/** Checks daemon health over `/api/health`. */
export async function fetchDaemonHealth(baseUrl = "/api"): Promise<DaemonHealth> {
  const response = await fetch(`${baseUrl}/health`);
  if (!response.ok) {
    throw new Error(`Daemon health check failed (${String(response.status)})`);
  }
  const health = (await response.json()) as DaemonHealth;
  reportRevision(health.revision);
  return health;
}

function readRevision(data: string): number | null {
  try {
    const parsed = JSON.parse(data) as { readonly revision?: number };
    return parsed.revision ?? null;
  } catch {
    return null;
  }
}

/**
 * Opens the stream a call lives on, and gives back how to close it, which leaves the call. `onLost`
 * runs when the daemon ends it, after which the call is over too.
 */
export function openCallStream(
  callId: string,
  onEvent: (event: unknown) => void,
  onLost: () => void,
  baseUrl = "/api",
): { readonly opened: Promise<void>; readonly close: () => void } {
  const query = new URLSearchParams({ callId, uiToken: resolveEmbeddedUiToken() ?? "" });
  const source = new EventSource(`${baseUrl}/events?${query.toString()}`);
  source.onmessage = (event: MessageEvent<string>) => onEvent(JSON.parse(event.data));
  const opened = new Promise<void>((resolve, reject) => {
    source.onerror = () => {
      source.close();
      reject(new Error("Airdust could not start the call"));
    };
    source.onopen = () => {
      source.onerror = () => {
        source.close();
        onLost();
      };
      resolve();
    };
  });
  return { opened, close: () => source.close() };
}

/**
 * Has `airdustd` push its store revision on every change and every (re)connect, and reconnects
 * until unsubscribed. Revision numbers start over when the daemon restarts.
 */
export function subscribeDaemonEvents(
  onConnectionChange: (connected: boolean) => void,
  baseUrl = "/api",
): () => void {
  const token = resolveEmbeddedUiToken();
  const eventsUrl =
    token !== undefined
      ? `${baseUrl}/events?uiToken=${encodeURIComponent(token)}`
      : `${baseUrl}/events`;
  let source: EventSource;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let silenceTimer: ReturnType<typeof setTimeout> | undefined;
  const watchForSilence = () => {
    clearTimeout(silenceTimer);
    silenceTimer = setTimeout(() => onConnectionChange(false), EVENTS_SILENCE_LIMIT_MS);
  };
  const noteActivity = () => {
    onConnectionChange(true);
    watchForSilence();
  };
  const connect = () => {
    watchForSilence();
    source = new EventSource(eventsUrl);
    source.onopen = noteActivity;
    source.addEventListener("ping", noteActivity);
    source.onmessage = (event: MessageEvent<string>) => {
      noteActivity();
      reportRevision(readRevision(event.data));
    };
    source.onerror = () => {
      onConnectionChange(false);
      if (source.readyState === EventSource.CLOSED) {
        clearTimeout(silenceTimer);
        retryTimer = setTimeout(connect, EVENTS_RETRY_DELAY_MS);
      }
    };
  };
  connect();
  return () => {
    clearTimeout(retryTimer);
    clearTimeout(silenceTimer);
    source.close();
  };
}
