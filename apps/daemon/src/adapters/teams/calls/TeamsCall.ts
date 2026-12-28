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
import { askSignedIn, postCallStep } from "./callService.ts";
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

/** One Teams call, from the moment it is prepared until it is left. */
export class TeamsCall {
  private readonly options: TeamsCallOptions;
  private trouter: TrouterSocket | undefined;
  private request: MeetingRequest | undefined;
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
    const { openSession } = this.options;
    const [relays, trouter] = await Promise.all([
      askSignedIn(openSession, fetchCallRelays),
      askSignedIn(openSession, (signedIn) => this.openTrouter(signedIn)),
    ]).catch((error: unknown) => {
      this.close();
      throw error;
    });
    const session = await openSession();
    if (this.isOver) throw new Error("The call was left");
    const self = {
      id: session.selfMri,
      displayName: session.displayName,
      endpointId: trouter.address.endpointId,
      participantId: NodeCrypto.randomUUID(),
      languageId: "en-US",
    };
    const links = buildCallLinks(trouter.address, this.options.callId);
    this.request = { meeting, self, links };
    this.found = this.askMeeting(session.callService, describeLookup({ meeting, self, links }));
    this.found.catch(() => undefined);
    return relays;
  }

  /** A call that ends meanwhile closes the connection too, whichever of the two comes first. */
  private async openTrouter(session: TeamsAuthSession): Promise<TrouterSocket> {
    const trouter = await TrouterSocket.open(session, this.options.readAuthToken(), {
      onRequest: (request) => {
        void this.receive(request).catch(() => this.options.emit({ kind: "failed" }));
      },
      onLost: () => this.options.emit({ kind: "lost" }),
    });
    this.trouter = trouter;
    if (this.isOver) trouter.close();
    return trouter;
  }

  /** Goes into the meeting with the sound the window offers. */
  async join(sdp: string): Promise<void> {
    const found = await this.found;
    const { request } = this;
    if (request === undefined || found === undefined) throw new Error("The call was left");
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
    if (url === undefined || this.request === undefined) return;
    this.answerUrl = undefined;
    this.ownSdp = sdp;
    await this.post(url, {
      mediaAnswer: {
        sender: this.request.self,
        mediaContent: describeMedia(toTeamsSdp(sdp), this.mediaLegId),
      },
    });
  }

  /** Leaves the call and closes everything that was opened for it. */
  async leave(): Promise<void> {
    if (this.isOver) return;
    const { request } = this;
    this.close();
    if (request !== undefined) await this.tellTeamsGoodbye(request.self);
  }

  private async tellTeamsGoodbye(self: CallSelf): Promise<void> {
    const leaveUrl = asString(this.meetingLinks["leave"]);
    if (leaveUrl === "") return;
    await insistOnGoodbye(() => this.post(leaveUrl, describeGoodbye(self)));
  }

  private close(): void {
    this.isOver = true;
    this.trouter?.close();
    this.request = undefined;
  }

  private end(): void {
    if (this.isOver) return;
    this.close();
    this.options.emit({ kind: "ended" });
  }

  private async post(url: string, body: Record<string, unknown>) {
    const { callId, openSession } = this.options;
    return askSignedIn(openSession, (session) => postCallStep(session, { callId, url, body }));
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
    const links = this.request?.links;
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
      selfId: this.request?.self.id ?? "",
      findPicture: this.options.findPicture,
    });
    this.options.emit({ kind: "people", people: listCallPeople(this.members) });
  }
}
