// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";

import type { CallEvent, CallRelay } from "@airdust/contracts";

import { asRecord, asString } from "../../jsonValue.ts";
import type { TeamsAuthSession } from "../teamsApi.ts";
import {
  type CallSelf,
  describeGoodbye,
  describeJoin,
  describeLookup,
  describeMedia,
  type MeetingRequest,
} from "./callBodies.ts";
import { buildCallLinks, readCallEvent } from "./callLinks.ts";
import { type CallMembers, listCallPeople, updateCallMembers } from "./callPeople.ts";
import { fetchCallRelays } from "./callRelays.ts";
import { fromTeamsSdp, toTeamsSdp } from "./callSdp.ts";
import { postCallStep } from "./callService.ts";
import { insistOnGoodbye } from "./goodbye.ts";
import { locateMeeting, type Meeting } from "./meeting.ts";
import type { TrouterRequest } from "./trouterFrames.ts";
import { TrouterSocket } from "./TrouterSocket.ts";

/** What a call needs from outside: whose it is, and where its news goes. */
export interface TeamsCallOptions {
  readonly callId: string;
  /** Gives a session that still works, also when a call takes hours. */
  readonly openSession: () => Promise<TeamsAuthSession>;
  readonly readAuthToken: () => string;
  readonly findPicture: (personId: string) => string | undefined;
  readonly emit: (event: CallEvent) => void;
}

interface Connected {
  readonly trouter: TrouterSocket;
  readonly request: MeetingRequest;
}

/** One Teams call, from the moment it is prepared until it is left. */
export class TeamsCall {
  private readonly options: TeamsCallOptions;
  private connected: Connected | undefined;
  private readonly mediaLegId = NodeCrypto.randomUUID();
  private members: CallMembers = new Map();
  /** Where to post what, as Teams last said for the meeting. */
  private meetingLinks: Record<string, unknown> = {};
  private found: Promise<Record<string, unknown>> | undefined;
  private ownSdp = "";
  private answerUrl: string | undefined;
  private isOver = false;

  constructor(options: TeamsCallOptions) {
    this.options = options;
  }

  /**
   * Opens the connection to Teams, and finds the servers the sound can go through. The meeting is
   * looked up meanwhile, while the window gets its sound ready.
   */
  async prepare(meeting: Meeting): Promise<Array<CallRelay>> {
    const session = await this.options.openSession();
    const [foundRelays, opened] = await Promise.allSettled([
      fetchCallRelays(session),
      TrouterSocket.open(session, this.options.readAuthToken(), {
        onRequest: (request) => {
          void this.receive(request).catch(() => this.options.emit({ kind: "failed" }));
        },
        onLost: () => this.options.emit({ kind: "lost" }),
      }),
    ]);
    if (opened.status === "rejected") throw opened.reason;
    const trouter = opened.value;
    if (foundRelays.status === "rejected" || this.isOver) {
      trouter.close();
      throw foundRelays.status === "rejected" ? foundRelays.reason : new Error("The call was left");
    }
    const self = {
      id: session.selfMri,
      displayName: session.displayName,
      endpointId: trouter.address.endpointId,
      participantId: NodeCrypto.randomUUID(),
      languageId: "en-US",
    };
    const links = buildCallLinks(trouter.address, this.options.callId);
    this.connected = { trouter, request: { meeting, self, links } };
    this.found = this.askMeeting(session.callService, describeLookup({ meeting, self, links }));
    this.found.catch(() => undefined);
    return foundRelays.value;
  }

  /** Goes into the meeting with the sound the window offers. */
  async join(sdp: string): Promise<void> {
    const found = await this.found;
    const { connected } = this;
    if (connected === undefined || found === undefined) throw new Error("The call was left");
    const { request } = connected;
    const meeting = locateMeeting(request.meeting, found);
    this.ownSdp = sdp;
    const media = describeMedia(toTeamsSdp(sdp), this.mediaLegId);
    await this.askMeeting(
      asString(found["conversationController"]),
      describeJoin({ ...request, meeting }, media),
    );
    if (this.isOver) await this.tellTeamsGoodbye(request.self);
  }

  /** Every answer about the meeting also says where to post next, and who is there. */
  private async askMeeting(url: string, body: Record<string, unknown>) {
    const answer = await this.post(url, body);
    this.meetingLinks = { ...this.meetingLinks, ...asRecord(answer["links"]) };
    if (!this.isOver) this.updateMembers(asRecord(answer["roster"]));
    return answer;
  }

  /** Sends what the window answered to the last offer of Teams. */
  async answer(sdp: string): Promise<void> {
    const url = this.answerUrl;
    if (url === undefined || this.connected === undefined) return;
    this.answerUrl = undefined;
    this.ownSdp = sdp;
    await this.post(url, {
      mediaAnswer: {
        sender: this.connected.request.self,
        mediaContent: describeMedia(toTeamsSdp(sdp), this.mediaLegId),
      },
    });
  }

  /** Leaves the call and closes everything that was opened for it. */
  async leave(): Promise<void> {
    if (this.isOver) return;
    const { connected } = this;
    this.close();
    if (connected !== undefined) await this.tellTeamsGoodbye(connected.request.self);
  }

  private async tellTeamsGoodbye(self: CallSelf): Promise<void> {
    const leaveUrl = asString(this.meetingLinks["leave"]);
    if (leaveUrl === "") return;
    await insistOnGoodbye(() => this.post(leaveUrl, describeGoodbye(self)));
  }

  private close(): void {
    this.isOver = true;
    this.connected?.trouter.close();
    this.connected = undefined;
  }

  private end(): void {
    if (this.isOver) return;
    this.close();
    this.options.emit({ kind: "ended" });
  }

  private async post(url: string, body: Record<string, unknown>) {
    const { callId, openSession } = this.options;
    return postCallStep(await openSession(), { callId, url, body });
  }

  private async receive({ url, body }: TrouterRequest): Promise<void> {
    if (this.isOver) return;
    const event = readCallEvent(url);
    if (event === "end" || event === "conversationEnd") this.end();
    if (event === "rosterUpdate") this.updateMembers(body);
    if (event === "mediaRenegotiation") this.takeOffer(body);
    if (event === "acceptance") await this.accept(asRecord(body["callAcceptance"]));
    if (event === "mediaAnswer") await this.accept(asRecord(body["mediaAnswer"]));
  }

  private async accept(acceptance: Record<string, unknown>): Promise<void> {
    const blob = asString(asRecord(acceptance["mediaContent"])["blob"]);
    if (blob !== "") {
      this.options.emit({ kind: "answer", sdp: fromTeamsSdp(blob, this.ownSdp) });
    }
    const receiptUrl = asString(asRecord(acceptance["links"])["acknowledgement"]);
    const links = this.connected?.request.links;
    if (receiptUrl === "" || links === undefined) return;
    const receipt = { callAcceptanceAcknowledgement: { links: links.accepted } };
    await this.post(receiptUrl, receipt).catch(() => undefined);
  }

  private takeOffer(body: Record<string, unknown>): void {
    const offer = asRecord(body["mediaNegotiation"] ?? body);
    const blob = asString(asRecord(offer["mediaContent"])["blob"]);
    const answerUrl = asString(asRecord(offer["links"])["mediaAnswer"]);
    if (blob === "" || answerUrl === "") return;
    this.answerUrl = answerUrl;
    this.options.emit({ kind: "offer", sdp: fromTeamsSdp(blob, this.ownSdp) });
  }

  private updateMembers(roster: Record<string, unknown>): void {
    this.members = updateCallMembers(this.members, roster, {
      selfId: this.connected?.request.self.id ?? "",
      findPicture: this.options.findPicture,
    });
    this.options.emit({ kind: "people", people: listCallPeople(this.members) });
  }
}
