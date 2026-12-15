import { describe, expect, it } from "vite-plus/test";

import { assertSessionTokenIdentity, parseRetryAfterMs, TeamsApiClient } from "./TeamsApi.ts";
import { parseTeamsMessage } from "./teamsMessageParser.ts";
import { extractTokenOid, getAuthTokenForTenant, type ExtractedToken } from "./tokenStore.ts";

function makeFakeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${header}.${body}.sig`;
}

function jsonResponse(body: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function makeAuthzResponse(skypeToken: string): Response {
  return jsonResponse({
    tokens: { skypeToken, expiresIn: 3600 },
    regionGtms: {
      chatService: "https://chat.test.local",
      middleTier: "https://mt.test.local",
      presenceUPS: "https://presence.test.local",
      unifiedPresence: "https://presence.test.local",
      ams: "https://ams.test.local",
    },
  });
}

const BASE_AUTH_TOKEN: ExtractedToken = {
  host: ".teams.microsoft.com",
  name: "authtoken",
  token: "header.payload.sig",
  tenantId: "tenant-acme",
  oid: "11111111-1111-1111-1111-111111111111",
  skypeId: "orgid:11111111-1111-1111-1111-111111111111",
  upn: "dirk@acme.dev",
  expiresAt: "2099-01-01T00:00:00.000Z",
};

describe("TeamsApi session identity guards", () => {
  it("requires a non-empty tenantId in TeamsApiClient and getAuthTokenForTenant", async () => {
    expect(() => new TeamsApiClient("")).toThrow("non-empty tenantId");
    expect(() => new TeamsApiClient("   ")).toThrow("non-empty tenantId");
    await expect(getAuthTokenForTenant("")).rejects.toThrow("non-empty tenantId");
    await expect(getAuthTokenForTenant("   ")).rejects.toThrow("non-empty tenantId");
  });

  it("extracts oid claims and enforces tenant and identity consistency", () => {
    expect(extractTokenOid({ oid: "  abc-123  " })).toBe("abc-123");
    expect(extractTokenOid({ oid: "   " })).toBeUndefined();
    expect(extractTokenOid(null)).toBeUndefined();

    const verified = assertSessionTokenIdentity("tenant-acme", BASE_AUTH_TOKEN, {
      tid: "tenant-acme",
      skypeid: "ORGID:11111111-1111-1111-1111-111111111111",
      oid: "11111111-1111-1111-1111-111111111111",
    });
    expect(verified.skypeId).toBe("orgid:11111111-1111-1111-1111-111111111111");

    expect(() =>
      assertSessionTokenIdentity("tenant-studio", BASE_AUTH_TOKEN, {
        tid: "tenant-studio",
      }),
    ).toThrow("authtoken tenant mismatch");

    expect(() =>
      assertSessionTokenIdentity("tenant-acme", BASE_AUTH_TOKEN, {
        tid: "tenant-studio",
        skypeid: "orgid:11111111-1111-1111-1111-111111111111",
      }),
    ).toThrow("skypeToken tenant mismatch");

    expect(() =>
      assertSessionTokenIdentity("tenant-acme", BASE_AUTH_TOKEN, {
        tid: "tenant-acme",
        skypeid: "orgid:22222222-2222-2222-2222-222222222222",
      }),
    ).toThrow("skypeToken identity mismatch");

    expect(() =>
      assertSessionTokenIdentity("tenant-acme", BASE_AUTH_TOKEN, {
        tid: "tenant-acme",
        oid: "22222222-2222-2222-2222-222222222222",
      }),
    ).toThrow("skypeToken oid mismatch");
  });
});

describe("TeamsApiClient resilience and coalescing", () => {
  it("coalesces concurrent ensureSession calls into a single authz request", async () => {
    let authzCalls = 0;
    const skypeJwt = makeFakeJwt({
      tid: "tenant-acme",
      skypeid: "orgid:11111111-1111-1111-1111-111111111111",
      oid: "11111111-1111-1111-1111-111111111111",
    });

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("/api/authsvc/v1.0/authz")) {
        authzCalls += 1;
        await Promise.resolve();
        return makeAuthzResponse(skypeJwt);
      }
      if (url.includes("/conversations")) {
        return jsonResponse({ conversations: [] });
      }
      if (url.includes("/calendarEvents")) {
        return jsonResponse({ value: [] });
      }
      if (url.includes("/getpresence")) {
        return jsonResponse([]);
      }
      return jsonResponse({}, 404);
    };

    const client = new TeamsApiClient("tenant-acme", {
      fetch: mockFetch,
      getAuthToken: async () => BASE_AUTH_TOKEN,
      now: () => 1_700_000_000_000,
    });

    const [convResult, calResult, presResult] = await Promise.all([
      client.syncConversationsAndTeams(80),
      client.listCalendarEvents("2026-12-14T00:00:00.000Z", "2026-12-22T00:00:00.000Z"),
      client.getPresence(["8:orgid:22222222-2222-2222-2222-222222222222"]),
    ]);

    expect(authzCalls).toBe(1);
    expect(convResult.conversations).toEqual([]);
    expect(calResult).toEqual([]);
    expect(presResult).toEqual([]);
  });

  it("retries 429 responses within 5s Retry-After and fails fast with status 429 above 5s", async () => {
    const nowMs = 1_700_000_000_000;
    expect(parseRetryAfterMs("0", nowMs)).toBe(1_000);
    expect(parseRetryAfterMs("2", nowMs)).toBe(2_000);
    expect(parseRetryAfterMs("120", nowMs)).toBe(60_000);
    expect(parseRetryAfterMs("Tue, 14 Nov 2023 22:13:23 GMT", nowMs)).toBe(3_000);

    const skypeJwt = makeFakeJwt({
      tid: "tenant-acme",
      skypeid: "orgid:11111111-1111-1111-1111-111111111111",
      oid: "11111111-1111-1111-1111-111111111111",
    });

    let currentNow = nowMs;
    const sleeps: Array<number> = [];
    let convCalls = 0;

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("/api/authsvc/v1.0/authz")) {
        return makeAuthzResponse(skypeJwt);
      }
      if (url.includes("/conversations")) {
        convCalls += 1;
        if (convCalls === 1) {
          return new Response("slow down", { status: 429, headers: { "Retry-After": "2" } });
        }
        if (convCalls === 2) {
          return jsonResponse({ conversations: [] });
        }
        return new Response("long limit", { status: 429, headers: { "Retry-After": "12" } });
      }
      return jsonResponse({}, 404);
    };

    const client = new TeamsApiClient("tenant-acme", {
      fetch: mockFetch,
      getAuthToken: async () => BASE_AUTH_TOKEN,
      now: () => currentNow,
      sleep: async (ms) => {
        sleeps.push(ms);
        currentNow += ms;
      },
    });

    const first = await client.syncConversationsAndTeams(80);
    expect(first.conversations).toEqual([]);
    expect(convCalls).toBe(2);
    expect(sleeps).toEqual([2_000]);

    let caught: unknown = null;
    try {
      await client.syncConversationsAndTeams(80);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as { status?: number }).status).toBe(429);
    expect(convCalls).toBe(3);

    let gated: unknown = null;
    try {
      await client.syncConversationsAndTeams(80);
    } catch (error) {
      gated = error;
    }
    expect((gated as { status?: number }).status).toBe(429);
    expect(convCalls).toBe(3);
  });

  it("invalidates token cache, refreshes session, and retries once on 401", async () => {
    let authzCalls = 0;
    let invalidateCalls = 0;
    let messageCalls = 0;
    let sentClientMessageId: string | undefined;

    const firstSkypeJwt = makeFakeJwt({
      tid: "tenant-acme",
      skypeid: "orgid:11111111-1111-1111-1111-111111111111",
      oid: "11111111-1111-1111-1111-111111111111",
      ver: "1",
    });
    const secondSkypeJwt = makeFakeJwt({
      tid: "tenant-acme",
      skypeid: "orgid:11111111-1111-1111-1111-111111111111",
      oid: "11111111-1111-1111-1111-111111111111",
      ver: "2",
    });

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("/api/authsvc/v1.0/authz")) {
        authzCalls += 1;
        return makeAuthzResponse(authzCalls === 1 ? firstSkypeJwt : secondSkypeJwt);
      }
      if (url.includes("/messages")) {
        messageCalls += 1;
        const headers = new Headers(init?.headers);
        if (headers.get("Authentication") === `skypetoken=${firstSkypeJwt}`) {
          return new Response("unauthorized", { status: 401 });
        }
        const parsed = JSON.parse(String(init?.body ?? "{}")) as { clientmessageid?: string };
        sentClientMessageId = parsed.clientmessageid;
        return jsonResponse({ OriginalArrivalTime: 1_700_000_000_500 });
      }
      return jsonResponse({}, 404);
    };

    const client = new TeamsApiClient("tenant-acme", {
      fetch: mockFetch,
      getAuthToken: async () => BASE_AUTH_TOKEN,
      invalidateTokenCache: () => {
        invalidateCalls += 1;
      },
      now: () => 1_700_000_000_000,
    });

    const result = await client.sendMessage({
      conversationId: "19:conv-1@unq.gbl.spaces",
      content: "Hello",
      format: "text",
      displayName: "Dirk",
      clientMessageId: "client-uuid-42",
    });

    expect(result.id).toBe("1700000000500");
    expect(authzCalls).toBe(2);
    expect(invalidateCalls).toBe(1);
    expect(messageCalls).toBe(2);
    expect(sentClientMessageId).toBe("client-uuid-42");
  });

  it("extracts clientMessageId from parsed Teams messages and normalizes blank values to null", () => {
    const withId = parseTeamsMessage({
      raw: {
        id: "1700000000500",
        clientmessageid: "  client-uuid-99  ",
        messagetype: "RichText/Html",
        content: "<p>Hello</p>",
        from: "8:orgid:11111111-1111-1111-1111-111111111111",
        imdisplayname: "Dirk",
        originalarrivaltime: "2026-12-15T10:00:00.000Z",
      },
      conversationId: "19:conv-1@unq.gbl.spaces",
      tenantId: "tenant-acme",
      selfMri: "8:orgid:11111111-1111-1111-1111-111111111111",
    });
    expect(withId?.clientMessageId).toBe("client-uuid-99");

    const withoutId = parseTeamsMessage({
      raw: {
        id: "1700000000501",
        clientmessageid: "   ",
        messagetype: "RichText/Html",
        content: "<p>Hi</p>",
        from: "8:orgid:22222222-2222-2222-2222-222222222222",
        imdisplayname: "Maya",
        originalarrivaltime: "2026-12-15T10:01:00.000Z",
      },
      conversationId: "19:conv-1@unq.gbl.spaces",
      tenantId: "tenant-acme",
      selfMri: "8:orgid:11111111-1111-1111-1111-111111111111",
    });
    expect(withoutId?.clientMessageId).toBeNull();
  });
});
