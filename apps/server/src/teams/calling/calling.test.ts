// @effect-diagnostics nodeBuiltinImport:off globalJsonInEffect:off -- Unit tests for Teams calling signaling PoC.
import * as NodeZlib from "node:zlib";

import { describe, expect, it } from "vite-plus/test";

import {
  buildAcceptanceAckPayload,
  buildCallControlHeaders,
  buildConversationLeaveUrl,
  buildTrouterCallbackLinks,
  joinTeamsMeeting,
  leaveTeamsCall,
} from "./epconvClient.ts";
import { parseTeamsMeetingLink } from "./meetingLink.ts";
import { fromNgcSdp, toNgcSdp } from "./sdpNgc.ts";
import { clearTrapIceCache, fetchTrapIceServers, parseTrapTokenPayload } from "./trapRelay.ts";
import {
  buildRegistrationPayload,
  buildTrouterAckFrame,
  classifyTrouterEvent,
  decodeTrouterFrame,
  TrouterClient,
  type TrouterSignalEvent,
  type TrouterSocketLike,
} from "./trouterClient.ts";

const SAMPLE_CHROMIUM_SDP = [
  "v=0",
  "o=- 123456789 2 IN IP4 127.0.0.1",
  "s=-",
  "t=0 0",
  "a=group:BUNDLE 0 1",
  "m=audio 9 UDP/TLS/RTP/SAVPF 111 103",
  "c=IN IP4 0.0.0.0",
  "a=mid:0",
  "a=sendrecv",
  "a=rtpmap:111 opus/48000/2",
  "a=ssrc:1001001 cname:teamdust",
  "a=candidate:1 1 UDP 2122260223 198.51.100.10 51234 typ host generation 0 network-id 1",
  "m=video 9 UDP/TLS/RTP/SAVPF 96 97 98 99 106 107 108 109",
  "c=IN IP4 0.0.0.0",
  "a=mid:1",
  "a=sendrecv",
  "a=rtpmap:96 VP8/90000",
  "a=rtpmap:97 rtx/90000",
  "a=fmtp:97 apt=96",
  "a=rtpmap:98 VP9/90000",
  "a=rtpmap:99 rtx/90000",
  "a=fmtp:99 apt=98",
  "a=rtpmap:106 H264/90000",
  "a=rtpmap:107 rtx/90000",
  "a=fmtp:107 apt=106",
  "a=rtpmap:108 H265/90000",
  "a=rtpmap:109 rtx/90000",
  "a=fmtp:109 apt=108",
  "a=ssrc:2002002 cname:teamdust",
].join("\r\n");

describe("parseTeamsMeetingLink", () => {
  it("parses scheduled and channel meetup-join URLs", () => {
    const scheduled = parseTeamsMeetingLink(
      "https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc123%40thread.v2/0?context=%7b%22Tid%22%3a%22tenant-1%22%2c%22Oid%22%3a%22org-1%22%7d",
    );
    expect(scheduled).toEqual({
      threadId: "19:meeting_abc123@thread.v2",
      messageId: "0",
      tenantId: "tenant-1",
      organizerId: "org-1",
      meetingType: "scheduled",
    });

    const channel = parseTeamsMeetingLink(
      "https://teams.cloud.microsoft/l/meetup-join/19%3achannel_xyz%40thread.tacv2/1734000000000?context=%7b%22Tid%22%3a%22t-2%22%2c%22Oid%22%3a%22o-2%22%7d",
    );
    expect(channel?.meetingType).toBe("channel");
    expect(channel?.messageId).toBe("1734000000000");
    expect(parseTeamsMeetingLink("https://example.com/l/meetup-join/19:a/0")).toBeNull();
  });
});

describe("sdpNgc", () => {
  it("prioritizes VideoToolbox H264/H265, converts to MS-SDP RTP/SAVP, and binds candidate IP/port", () => {
    const ngc = toNgcSdp({ sdp: SAMPLE_CHROMIUM_SDP });
    expect(ngc).toContain("a=msid-semantic: WMS *");
    expect(ngc).toContain("m=audio 51234 RTP/SAVP 111 103");
    expect(ngc).toContain("a=fmtp:111 minptime=10;useinbandfec=1;usedtx=1;maxaveragebitrate=40000");
    expect(ngc).toContain("c=IN IP4 198.51.100.10");
    expect(ngc).toContain("m=video 51234 RTP/SAVP 106 107 108 109 98 99 96 97");
    expect(ngc).toContain("profile-level-id=42C02A");
    expect(ngc).not.toContain("sps-pps-idr-in-keyframe");
    expect(ngc).toContain("a=label:main-audio");
    expect(ngc).toContain("a=label:main-video");
    expect(ngc).toContain("a=x-signaling-fb:* x-message app recv:dsh");
    expect(ngc).toContain("a=x-signaling-fb:* x-message app send:src recv:src,vc");
    expect(ngc).toContain("max-fs=3600");
    expect(ngc).toContain("max-br=2000");
    expect(ngc).toContain("a=x-ssrc-range:1001001-1001001");
    expect(ngc).toContain("a=x-ssrc-range:2002002-2002101");
    expect(ngc).not.toContain("generation 0");
  });

  it("supports an audio-only fast path that deactivates video m-lines and updates BUNDLE", () => {
    const ngc = toNgcSdp({ sdp: SAMPLE_CHROMIUM_SDP, audioOnly: true });
    expect(ngc).toContain("a=group:BUNDLE 0\r\n");
    expect(ngc).not.toContain("a=group:BUNDLE 0 1");
    expect(ngc).toContain("m=video 0 RTP/SAVP 34");
    expect(ngc).toContain("a=x-ssrc-range:1001001-1001001");
    expect(ngc).not.toContain("a=x-ssrc-range:2002002");
  });

  it("converts incoming MS-SDP RTP/SAVP + fingerprint to UDP/TLS/RTP/SAVPF", () => {
    const remoteNgc = [
      "v=0",
      "o=- 0 0 IN IP4 52.115.99.55",
      "s=session",
      "t=0 0",
      "m=video 50000 RTP/SAVP 106",
      "a=fingerprint:sha-256 AA:BB",
      "a=mid:1",
      "a=label:main-video",
      "a=x-source-streamid:201",
      "a=x-ssrc-range:3000-3099",
      "a=x-caps:106 1920:1080:30",
      "a=fmtp:106 profile-level-id=42e01f;max-br=1500",
    ].join("\r\n");

    const browserSdp = fromNgcSdp(remoteNgc);
    expect(browserSdp).toContain("m=video 50000 UDP/TLS/RTP/SAVPF 106");
    expect(browserSdp).toContain("a=ssrc:3000 cname:teams-main-video");
    expect(browserSdp).not.toContain("a=x-source-streamid:");
    expect(browserSdp).not.toContain("a=x-ssrc-range:");
    expect(browserSdp).not.toContain("a=x-caps:");
  });

  it("normalizes a live Microsoft Teams SFU answer with rejected video missing mid", () => {
    const liveSfuAnswer = [
      "v=0",
      "o=- 0 0 IN IP4 52.114.1.1",
      "s=session",
      "c=IN IP4 52.114.1.1",
      "b=CT:10000000",
      "t=0 0",
      "a=group:BUNDLE 0 1",
      "a=x-plaza-msi-range:1-100 101-200",
      "m=audio 3478 RTP/SAVP 111",
      "c=IN IP4 52.114.1.1",
      "a=x-signaling-fb:* x-message app send:dsh",
      "a=x-source-streamid:201",
      "a=rtcp:3478",
      "a=setup:passive",
      "a=ice-ufrag:QXC9",
      "a=ice-pwd:abcdef0123456789abcdef01",
      "a=rtcp-mux",
      "a=label:main-audio",
      "a=mid:0",
      "a=rtpmap:111 OPUS/48000/2",
      "a=ptime:20",
      "a=fingerprint:sha-256 AA:BB:CC",
      "a=x-ssrc-range:1000-1000",
      "m=video 0 RTP/AVP 107 99",
      "a=label:main-video",
    ].join("\r\n");

    const browserSdp = fromNgcSdp(liveSfuAnswer, SAMPLE_CHROMIUM_SDP);
    expect(browserSdp).not.toContain("a=x-plaza-msi-range:");
    expect(browserSdp).toContain("a=group:BUNDLE 0\r\n");
    expect(browserSdp).toContain("m=audio 3478 UDP/TLS/RTP/SAVPF 111");
    expect(browserSdp).toContain("a=ssrc:1000 cname:teams-main-audio");
    expect(browserSdp).toContain("m=video 0 UDP/TLS/RTP/SAVPF 107 99");
    expect(browserSdp).toContain("a=mid:1");
    expect(browserSdp).toContain("a=inactive");
  });
  it("drops mDNS .local candidates in toNgcSdp and normalizes backslash extmap URIs/IDs in fromNgcSdp", () => {
    const offerWithMdnsAndExtmaps = [
      "v=0",
      "o=- 1 2 IN IP4 127.0.0.1",
      "s=-",
      "t=0 0",
      "a=group:BUNDLE 0",
      "m=audio 9 UDP/TLS/RTP/SAVPF 111",
      "c=IN IP4 0.0.0.0",
      "a=mid:0",
      "a=sendrecv",
      "a=extmap:3 http://www.webrtc.org/experiments/rtp-hdrext/abs-send-time",
      "a=extmap:5 http://www.ietf.org/id/draft-holmer-rmcat-transport-wide-cc-extensions-01",
      "a=rtpmap:111 opus/48000/2",
      "a=candidate:1 1 udp 2122260223 1234abcd-5678-90ef-1234-567890abcdef.local 55000 typ host",
      "a=candidate:2 1 udp 1686052607 198.51.100.10 51234 typ srflx raddr 0.0.0.0 rport 0",
    ].join("\r\n");

    const ngcOffer = toNgcSdp({ sdp: offerWithMdnsAndExtmaps });
    expect(ngcOffer).not.toContain(".local");
    expect(ngcOffer).toContain("198.51.100.10 51234 typ srflx");

    const sfuAnswer = [
      "v=0",
      "o=- 0 0 IN IP4 52.114.1.1",
      "s=session",
      "t=0 0",
      "a=group:BUNDLE 0",
      "m=audio 3478 RTP/SAVP 111",
      "a=mid:0",
      "a=fingerprint:sha-256 AA:BB",
      String.raw`a=extmap:2 http:\\www.webrtc.org\experiments\rtp-hdrext\abs-send-time`,
      "a=extmap:4 http://www.webrtc.org/experiments/rtp-hdrext/abs-send-time",
      String.raw`a=extmap:3 http:\\www.ietf.org\id\draft-holmer-rmcat-transport-wide-cc-extensions-01`,
      "a=extmap:9 urn:ietf:params:rtp-hdrext:unoffered",
      "a=rtpmap:111 OPUS/48000/2",
    ].join("\r\n");

    const browserAnswer = fromNgcSdp(sfuAnswer, offerWithMdnsAndExtmaps);
    expect(
      browserAnswer.match(
        /a=extmap:3 http:\/\/www\.webrtc\.org\/experiments\/rtp-hdrext\/abs-send-time/g,
      )?.length,
    ).toBe(1);
    expect(browserAnswer).toContain(
      "a=extmap:5 http://www.ietf.org/id/draft-holmer-rmcat-transport-wide-cc-extensions-01",
    );
    expect(browserAnswer).not.toContain("\\");
    expect(browserAnswer).not.toContain("unoffered");
  });

  it("prioritizes audio/red and audio/opus and merges Opus FEC/DTX fmtp without duplicate keys", () => {
    const sdpWithRedAndOpusFmtp = [
      "v=0",
      "o=- 1 2 IN IP4 127.0.0.1",
      "s=-",
      "t=0 0",
      "a=group:BUNDLE 0",
      "m=audio 9 UDP/TLS/RTP/SAVPF 0 8 111 63 126",
      "c=IN IP4 0.0.0.0",
      "a=mid:0",
      "a=sendrecv",
      "a=rtpmap:0 PCMU/8000",
      "a=rtpmap:8 PCMA/8000",
      "a=rtpmap:111 opus/48000/2",
      "a=fmtp:111 minptime=20;useinbandfec=1;stereo=1;usedtx=0",
      "a=rtpmap:63 red/48000/2",
      "a=fmtp:63 111/111",
      "a=rtpmap:126 telephone-event/8000",
      "a=ssrc:1001001 cname:teamdust",
      "a=candidate:1 1 UDP 2122260223 198.51.100.10 51234 typ host",
    ].join("\r\n");

    const ngc = toNgcSdp({ sdp: sdpWithRedAndOpusFmtp });
    expect(ngc).toContain("m=audio 51234 RTP/SAVP 63 111 0 8 126");

    const fmtpLines = ngc.split("\r\n").filter((line) => line.startsWith("a=fmtp:111 "));
    expect(fmtpLines.length).toBe(1);
    const params = (fmtpLines[0] ?? "").slice("a=fmtp:111 ".length).split(";");
    const keys = params.map((entry) => entry.split("=")[0]);
    expect(new Set(keys).size).toBe(keys.length);
    expect(params).toContain("stereo=1");
    expect(params).toContain("minptime=10");
    expect(params).toContain("useinbandfec=1");
    expect(params).toContain("usedtx=1");
    expect(params).toContain("maxaveragebitrate=40000");
    expect(params).not.toContain("minptime=20");
    expect(params).not.toContain("usedtx=0");
  });
});

describe("trapRelay", () => {
  it("parses live TRAP /trap/tokens payloads into RTCIceServer configs with regional relays", async () => {
    const parsed = parseTrapTokenPayload(
      {
        tokens: [
          {
            realm: '"rtcmedia"',
            username: "turn-user",
            password: "turn-password",
          },
        ],
        expires: 604800,
      },
      "emea",
    );
    expect(parsed.expiresInSeconds).toBe(604800);
    expect(parsed.tokenCount).toBe(1);
    expect(parsed.iceServers[0]).toEqual({
      urls: [
        "turn:euaz.relay.teams.microsoft.com:3478?transport=udp",
        "turns:euaz.relay.teams.microsoft.com:443?transport=tcp",
        "turn:worldaz.relay.teams.microsoft.com:3478?transport=udp",
      ],
      username: "turn-user",
      credential: "turn-password",
    });
    expect(parsed.iceServers[1]).toEqual({
      urls: ["stun:euaz.relay.teams.microsoft.com:3478"],
    });

    const fetched = await fetchTrapIceServers({
      skypeToken: "skype-jwt",
      region: "global",
      fetchImpl: async (input, init) => {
        expect(String(input)).toBe("https://teams.microsoft.com/trap/tokens");
        const headers = init?.headers as Record<string, string>;
        expect(headers["X-Skypetoken"]).toBe("skype-jwt");
        expect(headers["api-version"]).toBe("2");
        return new Response(JSON.stringify({ tokens: [], expires: 3600 }), { status: 200 });
      },
    });
    expect(fetched.iceServers).toEqual([{ urls: ["stun:worldaz.relay.teams.microsoft.com:3478"] }]);
  });

  it("caches TRAP ICE servers per (cacheKey, region), enforces the 5-minute safety margin, and respects clearTrapIceCache", async () => {
    clearTrapIceCache();
    let fetchCount = 0;

    const makeFetch =
      (expires: number): typeof fetch =>
      async () => {
        fetchCount += 1;
        return new Response(
          JSON.stringify({
            tokens: [
              {
                username: `turn-user-${fetchCount}`,
                password: `turn-pass-${fetchCount}`,
              },
            ],
            expires,
          }),
          { status: 200 },
        );
      };

    try {
      const first = await fetchTrapIceServers({
        skypeToken: "tok-1",
        region: "emea",
        cacheKey: "tenant-1",
        fetchImpl: makeFetch(604800),
      });
      const cached = await fetchTrapIceServers({
        skypeToken: "tok-1",
        region: "emea",
        cacheKey: "tenant-1",
        fetchImpl: makeFetch(604800),
      });
      expect(fetchCount).toBe(1);
      expect(cached).toEqual(first);

      const otherRegion = await fetchTrapIceServers({
        skypeToken: "tok-1",
        region: "global",
        cacheKey: "tenant-1",
        fetchImpl: makeFetch(604800),
      });
      expect(fetchCount).toBe(2);
      expect(otherRegion.iceServers[0]?.username).toBe("turn-user-2");

      const noKeyOne = await fetchTrapIceServers({
        skypeToken: "tok-1",
        region: "emea",
        fetchImpl: makeFetch(604800),
      });
      const noKeyTwo = await fetchTrapIceServers({
        skypeToken: "tok-1",
        region: "emea",
        fetchImpl: makeFetch(604800),
      });
      expect(fetchCount).toBe(4);
      expect(noKeyOne.iceServers[0]?.username).toBe("turn-user-3");
      expect(noKeyTwo.iceServers[0]?.username).toBe("turn-user-4");

      await fetchTrapIceServers({
        skypeToken: "tok-1",
        region: "global",
        cacheKey: "tenant-expiring",
        fetchImpl: makeFetch(240),
      });
      await fetchTrapIceServers({
        skypeToken: "tok-1",
        region: "global",
        cacheKey: "tenant-expiring",
        fetchImpl: makeFetch(240),
      });
      expect(fetchCount).toBe(6);

      clearTrapIceCache();
      const afterClear = await fetchTrapIceServers({
        skypeToken: "tok-1",
        region: "emea",
        cacheKey: "tenant-1",
        fetchImpl: makeFetch(604800),
      });
      expect(fetchCount).toBe(7);
      expect(afterClear.iceServers[0]?.username).toBe("turn-user-7");
    } finally {
      clearTrapIceCache();
    }
  });
});

describe("trouterClient", () => {
  it("decodes gzipped cp call notifications and builds spec-compliant 3::: ACK frames", () => {
    const inner = JSON.stringify({
      callNotification: {
        from: { id: "8:orgid:caller-1", displayName: "Alice" },
        links: { attach: "https://api.flightproxy.teams.microsoft.com/attach" },
      },
    });
    const cp = NodeZlib.gzipSync(Buffer.from(inner, "utf8")).toString("base64");
    const envelope = JSON.stringify({ evt: 107, cp });
    const rawFrame = `3:::${JSON.stringify({
      id: 4242,
      method: "POST",
      url: "/v4/f/token/NGCallManagerWin",
      headers: {
        "MS-CV": "abc123.1",
        "trouter-request": '{"id":"req-1","src":"trouter2","port":31037}',
      },
      body: envelope,
    })}`;

    const decoded = decodeTrouterFrame(rawFrame);
    expect(decoded).not.toBeNull();
    if (!decoded) return;

    const event = classifyTrouterEvent(decoded);
    expect(event.kind).toBe("incomingCall");
    expect(
      (event.payload as { callNotification?: { from?: { id?: string } } }).callNotification?.from
        ?.id,
    ).toBe("8:orgid:caller-1");

    const ack = buildTrouterAckFrame(decoded, 200, 3);
    expect(ack.startsWith("3:::")).toBe(true);
    const ackObj = JSON.parse(ack.slice(4)) as {
      id: number;
      status: number;
      headers: Record<string, string>;
      body: string;
    };
    expect(ackObj.id).toBe(4242);
    expect(ackObj.status).toBe(200);
    expect(ackObj.headers["MS-CV"]).toBe("abc123.1.0");
    expect(ackObj.headers["trouter-request"]).toBe('{"id":"req-1","src":"trouter2","port":31037}');
    expect(ackObj.headers["trouter-client"]).toBe('{"cd":3}');
  });

  it("executes allocate -> Socket.IO handshake -> WS auth -> Registrar registration", async () => {
    const regIds: Array<string> = [];
    const requests: Array<{ url: string; method: string }> = [];
    const sentFrames: Array<string> = [];
    const receivedEvents: Array<TrouterSignalEvent> = [];
    const listeners = new Map<string, Array<(arg?: unknown) => void>>();

    const fakeSocket: TrouterSocketLike = {
      send(data) {
        sentFrames.push(data);
      },
      close() {},
      addEventListener(type, listener) {
        const list = listeners.get(type) ?? [];
        list.push(listener as (arg?: unknown) => void);
        listeners.set(type, list);
      },
    };

    let resolveRegistered: (() => void) | null = null;
    const registeredPromise = new Promise<void>((resolve) => {
      resolveRegistered = resolve;
    });

    const client = new TrouterClient({
      skypeToken: "skype-token-1",
      endpointId: "epid-test-1",
      onEvent: (event) => receivedEvents.push(event),
      onStateChange: (state) => {
        if (state === "registered") resolveRegistered?.();
      },
      fetchImpl: async (input, init) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        requests.push({ url, method });
        if (url.includes("/v4/a")) {
          return new Response(
            JSON.stringify({
              socketio: "https://trouter2-eu.trouter.teams.microsoft.com:443/",
              surl: "https://trouter2-eu.trouter.teams.microsoft.com:3443/v4/f/abc/",
              ccid: "ccid-1",
              ttl: 86400,
              connectparams: { sr: "sr-1", sig: "sig-1" },
            }),
            { status: 200 },
          );
        }
        if (url.includes("socket.io/1/?")) {
          return new Response("sess-999:180:180:websocket,xhr-polling", { status: 200 });
        }
        if (url.includes("/registrations")) {
          if (method === "POST" && typeof init?.body === "string") {
            const parsed = JSON.parse(init.body) as {
              clientDescription?: { appId?: string };
              registrationId?: string;
            };
            if (parsed.clientDescription?.appId === "NextGenCalling" && parsed.registrationId) {
              regIds.push(parsed.registrationId);
            }
          }
          return new Response("{}", { status: 202 });
        }
        return new Response("not found", { status: 404 });
      },
      webSocketFactory: () => {
        queueMicrotask(() => {
          for (const cb of listeners.get("open") ?? []) cb();
        });
        return fakeSocket;
      },
    });

    const allocation = await client.connect();
    expect(allocation.surl).toBe("https://trouter2-eu.trouter.teams.microsoft.com:3443/v4/f/abc/");

    for (const cb of listeners.get("message") ?? []) cb({ data: "1::" });
    await registeredPromise;
    await client.registerEndpoints();
    expect(regIds.length).toBe(2);
    expect(regIds[0]).toBe(regIds[1]);

    const deleted = await client.unregisterEndpoints();
    expect(deleted.length).toBe(2);
    expect(requests.filter((r) => r.method === "DELETE").length).toBe(2);

    expect(sentFrames.some((frame) => frame.includes('"name":"user.authenticate"'))).toBe(true);
    expect(sentFrames.some((frame) => frame.includes('"name":"user.activity"'))).toBe(true);
    expect(
      requests.filter((r) => r.method === "POST" && r.url.includes("/registrations")).length,
    ).toBe(6);

    for (const cb of listeners.get("message") ?? []) {
      cb({
        data: `3:::${JSON.stringify({
          id: 77,
          method: "POST",
          url: "/v4/f/abc/rosterUpdate",
          headers: { "MS-CV": "cv.1" },
          body: JSON.stringify({ participants: ["8:orgid:p1"] }),
        })}`,
      });
    }
    expect(receivedEvents[0]?.kind).toBe("rosterUpdate");
    expect(
      sentFrames.some((frame) => frame.includes('"id":77') && frame.includes('"status":200')),
    ).toBe(true);

    const regPayload = buildRegistrationPayload({
      appId: "SkypeSpacesWeb",
      templateKey: "SkypeSpacesWeb_2.3",
      path: `${allocation.surl}SkypeSpacesWeb`,
      registrationId: "epid-test-1",
    });
    expect(regPayload.registrationId).toBe("epid-test-1");
    client.stop();
  });

  it("classifies every buildTrouterCallbackLinks URL without misrouting mid-call updates", () => {
    const links = buildTrouterCallbackLinks("https://trouter/v4/f/tok/", "epid-1", "deadbeef");
    const kindOf = (url: string) =>
      classifyTrouterEvent({ id: 1, method: "POST", url, headers: {}, body: {} }).kind;

    expect(kindOf(links.conversationEnd)).toBe("callEnd");
    expect(kindOf(links.end)).toBe("callEnd");
    expect(kindOf(links.conversationUpdate)).toBe("rosterUpdate");
    expect(kindOf(links.rosterUpdate)).toBe("rosterUpdate");
    expect(kindOf(links.mediaRenegotiation)).toBe("mediaRenegotiation");
    expect(kindOf(links.mediaAnswer)).toBe("mediaAnswer");
    expect(kindOf(links.acceptance)).toBe("mediaAnswer");
    expect(kindOf(links.localParticipantUpdate)).toBe("callUpdate");
    expect(kindOf(links.addParticipantSuccess)).toBe("callUpdate");
    expect(kindOf(links.addParticipantFailure)).toBe("callUpdate");
    expect(kindOf(links.controlVideoStreaming)).toBe("callUpdate");
    expect(kindOf(links.csrcInfo)).toBe("callUpdate");
    expect(kindOf(links.dominantSpeakerInfo)).toBe("callUpdate");
    expect(kindOf(links.updateMediaDescriptions)).toBe("callUpdate");
    expect(kindOf(links.progress)).toBe("callUpdate");
    expect(kindOf(links.redirection)).toBe("callUpdate");
  });
});

describe("epconvClient", () => {
  it("builds meeting join, incoming attach/accept, and leave requests cleanly", async () => {
    const locator = parseTeamsMeetingLink(
      "https://teams.microsoft.com/l/meetup-join/19%3ameeting_demo%40thread.v2/0?context=%7b%22Tid%22%3a%22tid-1%22%2c%22Oid%22%3a%22oid-1%22%7d",
    );
    expect(locator).not.toBeNull();
    if (!locator) return;

    const result = await joinTeamsMeeting({
      skypeToken: "skype-jwt",
      locator,
      localParticipant: {
        mri: "8:orgid:me-1",
        displayName: "Dirk",
        endpointId: "epid-1",
      },
      trouterSurl: "https://trouter2.trouter.teams.microsoft.com:3443/v4/f/tok/",
      sdpOffer: toNgcSdp({ sdp: SAMPLE_CHROMIUM_SDP }),
      fetchImpl: async (input, init) => {
        expect(String(input)).toBe("https://api.flightproxy.teams.microsoft.com/api/v2/epconv");
        const headers = init?.headers as Record<string, string>;
        expect(headers["X-Skypetoken"]).toBe("skype-jwt");
        expect(headers["X-Microsoft-Skype-Client"]).toContain("SkypeSpaces/");
        const parsed = JSON.parse(String(init?.body)) as {
          groupChat: { threadId: string; messageId: string };
          meetingInfo: { tenantId: string; organizerId: string };
          callInvitation: { mediaContent: { contentType: string } };
        };
        expect(parsed.groupChat.threadId).toBe("19:meeting_demo@thread.v2");
        expect(parsed.meetingInfo.tenantId).toBe("tid-1");
        expect(parsed.meetingInfo.organizerId).toBe("oid-1");
        expect(parsed.callInvitation.mediaContent.contentType).toBe("application/sdp-ngc-1.0");
        return new Response(
          JSON.stringify({
            conversation: {
              conversationController: "https://conv-euwe-01.conv.skype.com/conv/xyz?i=1",
            },
            callAcceptance: {
              mediaContent: {
                contentType: "application/sdp-ngc-1.0",
                blob: "v=0\r\n",
              },
            },
          }),
          { status: 201 },
        );
      },
    });

    expect(result.status).toBe(201);
    expect(result.leaveUrl).toBe(
      "https://api.flightproxy.teams.microsoft.com/api/v2/ep/conv-euwe-01.conv.skype.com/conv/xyz/leave?i=1",
    );
    expect(result.sdpAnswer).toBe("v=0");

    const leaveStatus = await leaveTeamsCall({
      skypeToken: "skype-jwt",
      leaveUrl: result.leaveUrl ?? "",
      fetchImpl: async () => new Response(null, { status: 204 }),
    });
    expect(leaveStatus).toBe(204);

    const links = buildTrouterCallbackLinks("https://trouter/v4/f/x/", "epid-1", "deadbeef");
    const ack = buildAcceptanceAckPayload(links);
    expect(ack.callAcceptanceAcknowledgement).toBeDefined();
    expect(buildConversationLeaveUrl("https://conv.skype.com/conv/1?a=2")).toBe(
      "https://api.flightproxy.teams.microsoft.com/api/v2/ep/conv.skype.com/conv/1/leave?a=2",
    );
    expect(buildCallControlHeaders({ skypeToken: "tok" })["ms-teams-ring"]).toBe("general");
  });
});
