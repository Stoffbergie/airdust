// @effect-diagnostics globalDate:off globalTimers:off -- Unit tests for Trouter v4 protocol parsing and WebSocket client lifecycle.
import { describe, expect, it } from "vite-plus/test";

import type { TeamsApiClient, TeamsAuthSession } from "./TeamsApi.ts";
import {
  parseActivityNotification,
  parseSocketIoFrame,
  parseSocketIoHandshake,
  parseTeamsEventPayload,
  type TrouterDomainEvent,
} from "./teamsMessageParser.ts";
import { computeReconnectDelayMs, TrouterClient, type WebSocketLike } from "./TrouterClient.ts";

class FakeWebSocket implements WebSocketLike {
  readyState = 0;
  readonly sent: Array<string> = [];
  readonly listeners = new Map<string, Array<(event: unknown) => void>>();
  closed = false;

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.readyState = 3;
    this.emit("close", {});
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  open(): void {
    this.readyState = 1;
    this.emit("open", {});
  }

  receive(data: string): void {
    this.emit("message", { data });
  }

  private emit(type: string, event: unknown): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event);
    }
  }
}

function fakeSession(): TeamsAuthSession {
  return {
    tenantId: "tenant-acme",
    upn: "dirk@acme.dev",
    skypeId: "orgid:self-1",
    selfMri: "8:orgid:self-1",
    region: "emea",
    authToken: {
      host: "teams.microsoft.com",
      name: "authtoken",
      token: "eyJ.eyJ.sig",
      expiresAt: "2099-01-01T00:00:00.000Z",
    },
    skypeToken: "skype-token-123",
    skypeExpiresAtMs: Date.now() + 3_600_000,
    regionGtms: {
      chatService: "https://emea.ng.msg.teams.microsoft.com",
      middleTier: "https://teams.microsoft.com/api/mt/emea",
      presenceUPS: "https://presence.teams.microsoft.com",
      unifiedPresence: "https://presence.teams.microsoft.com",
      ams: "https://api.asm.skype.com",
      callingConversationServiceUrl:
        "https://api-emea.flightproxy.teams.microsoft.com/api/v2/epconv",
      callingRegistrarUrl: "https://teams.microsoft.com/registrar/prod/V2/registrations",
    },
  };
}

describe("Trouter protocol & client", () => {
  it("parses Socket.IO v1 handshakes, frames, and Teams event payloads", () => {
    const handshake = parseSocketIoHandshake("sid-abc:60:60:websocket,xhr-polling");
    expect(handshake).toEqual({
      sessionId: "sid-abc",
      heartbeatTimeoutSeconds: 60,
      closeTimeoutSeconds: 60,
    });

    expect(parseSocketIoFrame("2::")).toEqual({ kind: "heartbeat" });
    expect(parseSocketIoFrame("1::")).toEqual({ kind: "connect" });
    expect(parseSocketIoFrame("0::")).toEqual({ kind: "disconnect" });

    const msgFrame = parseSocketIoFrame(
      '3:12+::{"id":42,"method":"POST","url":"/trouter/v4/f/x","body":"{\\"eventMessages\\":[]}"}',
    );
    expect(msgFrame.kind).toBe("message");
    if (msgFrame.kind === "message") {
      expect(msgFrame.ackId).toBe("12");
      expect(msgFrame.payload.id).toBe(42);
    }

    const events = parseTeamsEventPayload({
      tenantId: "tenant-acme",
      selfMri: "8:orgid:self-1",
      payload: {
        eventMessages: [
          {
            resourceType: "NewMessage",
            resource: {
              id: "1700000001000",
              messagetype: "RichText/Html",
              conversationLink:
                "https://emea.ng.msg.teams.microsoft.com/v1/users/ME/conversations/19%3Amaya_dirk%40unq.gbl.spaces",
              from: "https://emea.ng.msg.teams.microsoft.com/v1/users/ME/contacts/8:orgid:maya",
              imdisplayname: "Maya Lin",
              content: "<p>Live over Trouter!</p>",
              originalarrivaltime: "2026-12-15T12:00:00.000Z",
              properties: {},
            },
          },
          {
            resourceType: "NewMessage",
            resource: {
              id: "typing-1",
              messagetype: "Control/Typing",
              conversationLink:
                "https://emea.ng.msg.teams.microsoft.com/v1/users/ME/conversations/19%3Amaya_dirk%40unq.gbl.spaces",
              from: "8:orgid:maya",
              imdisplayname: "Maya Lin",
            },
          },
          {
            resourceType: "ConversationUpdate",
            resourceLink:
              "https://emea.ng.msg.teams.microsoft.com/v1/users/ME/conversations/19%3Amaya_dirk%40unq.gbl.spaces",
            resource: {
              id: "19:maya_dirk@unq.gbl.spaces",
              properties: {
                consumptionhorizons: JSON.stringify({
                  version: 1,
                  consumptionhorizons: [
                    { id: "8:orgid:maya", consumptionhorizon: "1765800000000;1765800001000;0" },
                    { id: "8:orgid:self-1", consumptionhorizon: "1765800000000;1765800001000;0" },
                  ],
                }),
              },
            },
          },
        ],
      },
    });

    expect(events).toHaveLength(3);
    expect(events[0]?._tag).toBe("NewMessage");
    if (events[0]?._tag === "NewMessage") {
      expect(events[0].conversationId).toBe("19:maya_dirk@unq.gbl.spaces");
      expect(events[0].message.plainText).toBe("Live over Trouter!");
      expect(events[0].message.isSelf).toBe(false);
    }
    expect(events[1]).toEqual({
      _tag: "Typing",
      conversationId: "19:maya_dirk@unq.gbl.spaces",
      userMri: "8:orgid:maya",
      displayName: "Maya Lin",
      isTyping: true,
    });
    expect(events[2]).toEqual({
      _tag: "ReadReceipt",
      conversationId: "19:maya_dirk@unq.gbl.spaces",
      receipts: [{ userMri: "8:orgid:maya", readUpToMs: 1765800000000, readAtMs: 1765800001000 }],
      selfHorizon: null,
    });

    const activity = parseActivityNotification({
      tenantId: "tenant-acme",
      notificationsHorizonMs: Date.parse("2026-12-15T11:00:00.000Z"),
      raw: {
        id: "notif-1",
        originalarrivaltime: "2026-12-15T12:00:00.000Z",
        properties: {
          activity: JSON.stringify({
            activityType: "mention",
            activitySubtype: "chatMention",
            sourceThreadId: "19:maya_dirk@unq.gbl.spaces",
            sourceMessageId: "msg-99",
            sourceUserImDisplayName: "Maya Lin",
            messagePreview: "@Dirk can you check Trouter?",
          }),
        },
      },
      conversationTitleLookup: () => "Maya Lin",
    });
    expect(activity).toMatchObject({
      id: "mention:19:maya_dirk@unq.gbl.spaces:msg-99",
      kind: "mention",
      conversationId: "19:maya_dirk@unq.gbl.spaces",
      conversationTitle: "Maya Lin",
      actorName: "Maya Lin",
      isUnread: true,
    });
  });

  it("caps exponential backoff reconnect delays cleanly", () => {
    expect(computeReconnectDelayMs(0, 0)).toBe(1_000);
    expect(computeReconnectDelayMs(1, 0)).toBe(2_000);
    expect(computeReconnectDelayMs(2, 0)).toBe(4_000);
    expect(computeReconnectDelayMs(10, 1)).toBe(60_000);
  });

  it("connects, registers surl, replies to heartbeats, acknowledges pushed frames, and delivers events", async () => {
    const sockets: Array<FakeWebSocket> = [];
    const registeredSurls: Array<string> = [];
    const receivedEvents: Array<TrouterDomainEvent> = [];
    const connectionStates: Array<boolean> = [];
    let verifiedCount = 0;
    let messageLossCount = 0;

    let resolveSocketCreated: (ws: FakeWebSocket) => void = () => {};
    let socketCreated = new Promise<FakeWebSocket>((resolve) => {
      resolveSocketCreated = resolve;
    });
    const nextSocketCreated = () => {
      socketCreated = new Promise<FakeWebSocket>((resolve) => {
        resolveSocketCreated = resolve;
      });
      return socketCreated;
    };
    let resolveConnected: () => void = () => {};
    let connected = new Promise<void>((resolve) => {
      resolveConnected = resolve;
    });
    const nextConnected = () => {
      connected = new Promise<void>((resolve) => {
        resolveConnected = resolve;
      });
      return connected;
    };

    const fakeApi = {
      ensureSession: async () => fakeSession(),
      registerTrouterEndpoint: async (opts: { readonly surl: string }) => {
        registeredSurls.push(opts.surl);
      },
    } as unknown as TeamsApiClient;

    const makeResponse = (body: string, status = 200): Response =>
      ({
        ok: status >= 200 && status < 300,
        status,
        json: async () => JSON.parse(body),
        text: async () => body,
      }) as unknown as Response;

    const fetchMock: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/v4/a")) {
        return makeResponse(
          JSON.stringify({
            ccid: "ccid-1",
            socketio: "https://trouter-test.trouter.teams.microsoft.com:443/",
            surl: "https://trouter-test.trouter.teams.microsoft.com:443/v4/f/token-xyz/",
            connectparams: { sr: "sr-1", sig: "sig-1" },
            ttl: 3600,
          }),
        );
      }
      if (url.includes("socket.io/1/")) {
        return makeResponse("ws-session-1:60:60:websocket");
      }
      return makeResponse("Not found", 404);
    };

    const client = new TrouterClient({
      apiClient: fakeApi,
      fetchImpl: fetchMock,
      createWebSocket: () => {
        const ws = new FakeWebSocket();
        sockets.push(ws);
        resolveSocketCreated(ws);
        return ws;
      },
      onEvents: (events) => receivedEvents.push(...events),
      onConnectionChange: (isConnected) => {
        connectionStates.push(isConnected);
        if (isConnected) resolveConnected();
      },
      onVerified: () => {
        verifiedCount += 1;
      },
      onMessageLoss: () => {
        messageLossCount += 1;
      },
    });

    client.start();
    const ws = await socketCreated;
    expect(ws).toBeDefined();

    ws.open();
    await connected;

    expect(registeredSurls).toEqual([
      "https://trouter-test.trouter.teams.microsoft.com:443/v4/f/token-xyz/",
    ]);
    expect(connectionStates).toContain(true);
    expect(verifiedCount).toBe(0);

    ws.receive("2::");
    expect(ws.sent).toContain("2::");
    expect(verifiedCount).toBe(0);

    const pushedBody = JSON.stringify({
      eventMessages: [
        {
          resourceType: "NewMessage",
          resource: {
            id: "msg-live-1",
            messagetype: "Text",
            conversationLink:
              "https://emea.ng.msg.teams.microsoft.com/v1/users/ME/conversations/19%3Amaya_dirk%40unq.gbl.spaces",
            from: "8:orgid:maya",
            imdisplayname: "Maya Lin",
            content: "Instant Trouter push",
            originalarrivaltime: "2026-12-15T12:15:00.000Z",
          },
        },
      ],
    });
    ws.receive(`3:::${JSON.stringify({ id: 99, method: "POST", body: pushedBody })}`);

    expect(verifiedCount).toBe(1);

    expect(
      ws.sent.some((frame) => frame.includes('"id":99') && frame.includes('"status":200')),
    ).toBe(true);
    expect(receivedEvents).toHaveLength(1);
    expect(receivedEvents[0]?._tag).toBe("NewMessage");

    ws.receive('5:1+::{"name":"trouter.message_loss","args":[]}');
    expect(messageLossCount).toBe(1);

    const secondSocketPromise = nextSocketCreated();
    const secondConnectedPromise = nextConnected();
    client.reconnectNow();
    expect(ws.closed).toBe(true);
    const secondWs = await secondSocketPromise;
    expect(secondWs).not.toBe(ws);
    secondWs.open();
    await secondConnectedPromise;
    expect(registeredSurls).toHaveLength(2);

    client.stop();
    expect(secondWs.closed).toBe(true);
    expect(connectionStates[connectionStates.length - 1]).toBe(false);
  });
});
