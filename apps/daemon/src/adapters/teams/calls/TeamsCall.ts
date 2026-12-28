// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";

import type { CallEvent, CallRelay } from "@airdust/contracts";

import { asRecord, asString } from "../../jsonValue.ts";
import type { TeamsAuthSession } from "../teamsApi.ts";
import { buildCallLinks, type CallLinks } from "./callLinks.ts";
import { type CallPeople, updateCallPeople } from "./callPeople.ts";
import { fetchCallRelays } from "./callRelays.ts";
import {
  type CallSelf,
  describeMedia,
  joinMeeting,
  leaveMeeting,
  postCallStep,
} from "./callRequests.ts";
import { fromTeamsSdp, toTeamsSdp } from "./callSdp.ts";
import { insistOnGoodbye } from "./goodbye.ts";
import type { MeetingPlace } from "./meetingPlace.ts";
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
  readonly links: CallLinks;
  readonly self: CallSelf;
}

/** One Teams call, from the moment it is prepared until it is left. */
export class TeamsCall {
  private readonly options: TeamsCallOptions;
  private connected: Connected | undefined;
  private people: CallPeople = new Map();
  private ownSdp = "";
  private leaveUrl: string | undefined;
  private answerUrl: string | undefined;
  private isOver = false;

  constructor(options: TeamsCallOptions) {
    this.options = options;
  }

  /** Opens the connection to Teams, and finds the servers the sound can go through. */
  async prepare(): Promise<Array<CallRelay>> {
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
    this.connected = { trouter, links: buildCallLinks(trouter.address, this.options.callId), self };
    return foundRelays.value;
  }

  async join(place: MeetingPlace, sdp: string): Promise<void> {
    const { connected } = this;
    if (connected === undefined || this.isOver) throw new Error("The call was left");
    const { links, self } = connected;
    const { callId } = this.options;
    this.ownSdp = sdp;
    const session = await this.options.openSession();
    const joined = await joinMeeting(session, callId, {
      place,
      self,
      links,
      sdp: toTeamsSdp(sdp),
    });
    this.leaveUrl ??= joined.leaveUrl;
    if (this.isOver) {
      await this.tellTeamsGoodbye(self);
      return;
    }
    if (joined.acceptance !== undefined) await this.accept(joined.acceptance);
  }

  /** Sends what the window answered to the last offer of Teams. */
  async answer(sdp: string): Promise<void> {
    const url = this.answerUrl;
    if (url === undefined || this.connected === undefined) return;
    this.answerUrl = undefined;
    this.ownSdp = sdp;
    await this.post(url, {
      mediaAnswer: {
        sender: this.connected.self,
        mediaContent: describeMedia(toTeamsSdp(sdp)),
      },
    });
  }

  /** Leaves the call and closes everything that was opened for it. */
  async leave(): Promise<void> {
    if (this.isOver) return;
    const { connected } = this;
    this.close();
    if (connected !== undefined) await this.tellTeamsGoodbye(connected.self);
  }

  private async tellTeamsGoodbye(self: CallSelf): Promise<void> {
    const { leaveUrl } = this;
    if (leaveUrl === undefined) return;
    const { callId, openSession } = this.options;
    await insistOnGoodbye(async () => leaveMeeting(await openSession(), callId, leaveUrl, self));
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

  private async post(url: string, body: Record<string, unknown>): Promise<void> {
    await postCallStep(await this.options.openSession(), this.options.callId, url, body);
  }

  private async receive({ url, body }: TrouterRequest): Promise<void> {
    if (this.isOver) return;
    if (/\/(?:end|convEnd)\//.test(url)) this.end();
    else if (url.includes("/rosterUpdate/")) this.updatePeople(body);
    else if (url.includes("/mediaRenegotiation/")) this.takeOffer(body);
    else if (/\/(?:acceptance|mediaAnswer)\//.test(url)) {
      await this.accept(asRecord(body["callAcceptance"] ?? body["mediaAnswer"] ?? body));
    } else this.updateSpeaker(body);
  }

  private async accept(acceptance: Record<string, unknown>): Promise<void> {
    const blob = asString(asRecord(acceptance["mediaContent"])["blob"]);
    if (blob !== "") {
      this.options.emit({ kind: "answer", sdp: fromTeamsSdp(blob, this.ownSdp) });
    }
    const receiptUrl = asString(asRecord(acceptance["links"])["acknowledgement"]);
    const links = this.connected?.links;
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

  private updatePeople(body: Record<string, unknown>): void {
    const leaveUrl = asString(asRecord(body["links"])["leave"]);
    if (leaveUrl !== "") this.leaveUrl = leaveUrl;
    this.people = updateCallPeople(this.people, body, {
      selfId: this.connected?.self.id ?? "",
      findPicture: this.options.findPicture,
    });
    this.options.emit({ kind: "people", people: [...this.people.values()] });
  }

  private updateSpeaker(body: Record<string, unknown>): void {
    const history = asRecord(body["dominantSpeakerInformation"])["dominantSpeakerHistory"];
    const personId = Array.isArray(history) ? asString(history[0]) : "";
    if (personId !== "") this.options.emit({ kind: "speaker", personId });
  }
}
