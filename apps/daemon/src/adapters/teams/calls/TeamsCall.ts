// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";

import type { CallEvent, CallRelay } from "@airdust/contracts";

import { asRecord, asString } from "../../jsonValue.ts";
import type { TeamsAuthSession } from "../teamsApi.ts";
import {
  describeGoodbye,
  describeJoin,
  describeLookup,
  describeMedia,
  describeMeetingAddress,
  describeMute,
  describeSoundAddress,
} from "./callBodies.ts";
import { CallLine, type CallLineOptions } from "./CallLine.ts";
import { describeCodes, logCall, logCallFailure } from "./callLog.ts";
import {
  type CallMembers,
  describeRoster,
  findSelf,
  isMutedAnew,
  listCallPeople,
  updateCallMembers,
} from "./callPeople.ts";
import { fetchCallRelays } from "./callRelays.ts";
import { fromTeamsSdp, toTeamsSdp } from "./callSdp.ts";
import { askSignedIn } from "./callService.ts";
import { insistOnGoodbye } from "./goodbye.ts";
import { locateMeeting, type Meeting } from "./meeting.ts";

/** What a call needs from outside: whose it is, and where its news goes. */
export interface TeamsCallOptions extends Pick<
  CallLineOptions,
  "callId" | "openSession" | "readAuthToken"
> {
  readonly findPicture: (personId: string) => string | undefined;
  /** Throws when Airdust may no longer send as this account. Leaving a call does not ask. */
  readonly requireAllowed: () => void;
  readonly emit: (event: CallEvent) => void;
}

/** One Teams call, from the moment it is prepared until it is left. */
export class TeamsCall {
  private readonly options: TeamsCallOptions;
  private readonly mediaLegId = NodeCrypto.randomUUID();
  private line: CallLine | undefined;
  private members: CallMembers = new Map();
  private meeting: Meeting | undefined;
  private found: Promise<Record<string, unknown>> | undefined;
  /** Where to post what, as Teams last said for the meeting. */
  private meetingLinks: Record<string, unknown> = {};
  /** The same for the side of Teams that carries the sound. */
  private soundLinks: Record<string, unknown> = {};
  private ownSdp = "";
  private answerUrl: string | undefined;
  private isMuted = true;
  private muteChanges = 0;
  private isWaiting = false;
  private lastRosterNote = "";
  private isForbidden = false;
  private isOver = false;

  constructor(options: TeamsCallOptions) {
    this.options = options;
  }

  /**
   * Finds the servers the sound can go through. The connection to Teams is opened and the meeting
   * looked up meanwhile, while the window gets its sound ready. `join` waits for that.
   */
  async prepare(meeting: Meeting): Promise<Array<CallRelay>> {
    const { openSession } = this.options;
    const session = await openSession();
    logCall("signed in");
    if (this.isOver) throw new Error("The call was left");
    this.meeting = meeting;
    this.found = this.findMeeting(session, meeting);
    this.found.catch(() => undefined);
    const relays = await askSignedIn(openSession, fetchCallRelays).catch((error: unknown) => {
      this.close();
      throw error;
    });
    logCall("knows the relays");
    return relays;
  }

  private async findMeeting(
    session: TeamsAuthSession,
    meeting: Meeting,
  ): Promise<Record<string, unknown>> {
    const line = await this.openLine();
    if (this.isOver) throw new Error("The call was left");
    logCall("connected to Teams");
    const found = await this.askMeeting(session.callService, describeLookup(meeting, line));
    logCall("found the meeting");
    return found;
  }

  /** A call that ends meanwhile closes the line too, whichever of the two comes first. */
  private async openLine(): Promise<CallLine> {
    const { callId, openSession, readAuthToken, emit } = this.options;
    const line = await CallLine.open({
      callId,
      openSession,
      readAuthToken,
      onEvent: (event, body) => {
        const received = logCallFailure("follow Teams", () => this.receive(event, body));
        void received.catch(() => emit({ kind: "failed" }));
      },
      tellAddress: () => this.tellAddress(),
      onLost: () => emit({ kind: "lost" }),
    });
    if (this.isOver) line.close();
    else this.line = line;
    return line;
  }

  /**
   * Goes into the meeting with the sound the window offers. Says whether the others also see if
   * this side is muted, as the call goes on without that.
   */
  async join(sdp: string, isMuted: boolean): Promise<boolean> {
    this.isMuted = isMuted;
    const found = await this.found;
    const { line, meeting } = this;
    if (line === undefined || meeting === undefined || found === undefined) {
      throw new Error("The call was left");
    }
    this.ownSdp = sdp;
    const address = line.links.roster.rosterUpdate;
    const invitation = describeJoin(locateMeeting(meeting, found), line, this.describeSound(sdp));
    const joinUrl = asString(found["conversationController"]);
    try {
      await this.askMeeting(joinUrl, invitation, this.requireAllowed);
    } catch (error) {
      if (this.isForbidden) return false;
      throw error;
    }
    logCall("Teams took the request to join");
    if (this.isOver) {
      await this.sayGoodbye(line);
      return false;
    }
    if (line.links.roster.rosterUpdate !== address) await this.tellAddress();
    return this.tellMuted().then(
      () => true,
      () => false,
    );
  }

  /** Sends what the window answered to the last offer of Teams. */
  async answer(sdp: string): Promise<void> {
    const { line, answerUrl } = this;
    if (answerUrl === undefined || line === undefined) return;
    this.answerUrl = undefined;
    this.ownSdp = sdp;
    const mediaAnswer = { sender: line.self, mediaContent: this.describeSound(sdp) };
    try {
      await line.post(answerUrl, { mediaAnswer }, this.requireAllowed);
    } catch (error) {
      if (!this.isForbidden) throw error;
    }
  }

  /** Lets the others see whether this side is muted. */
  async mute(isMuted: boolean): Promise<void> {
    this.isMuted = isMuted;
    await this.tellMuted();
  }

  /** Leaves the call and closes everything that was opened for it. */
  async leave(): Promise<void> {
    const { line, isOver } = this;
    if (!isOver) logCall("left");
    this.close();
    if (line !== undefined && !isOver) await this.sayGoodbye(line);
  }

  /** Without what this holds back the call cannot go on, so the window ends it and says why. */
  private readonly requireAllowed = (): void => {
    try {
      this.options.requireAllowed();
    } catch (error) {
      this.isForbidden = true;
      const problem = error instanceof Error ? error.message : undefined;
      logCall(`not allowed: ${problem ?? ""}`);
      this.options.emit({ kind: "failed", problem });
      throw error;
    }
  };

  private describeSound(sdp: string) {
    return describeMedia(toTeamsSdp(sdp), this.mediaLegId);
  }

  /** Every answer about the meeting also says where to post next, and who is there. */
  private async askMeeting(
    url: string,
    body: Record<string, unknown>,
    beforeAttempt?: () => void,
  ): Promise<Record<string, unknown>> {
    const answer = asRecord(await this.line?.post(url, body, beforeAttempt));
    this.meetingLinks = { ...this.meetingLinks, ...asRecord(answer["links"]) };
    if (!this.isOver) this.updateMembers(asRecord(answer["roster"]));
    return answer;
  }

  private async tellMuted(): Promise<void> {
    const url = asString(this.meetingLinks["updateEndpointState"]);
    if (url === "" || this.line === undefined) return;
    this.muteChanges += 1;
    await this.line.post(url, describeMute(this.line.self, this.isMuted, this.muteChanges));
  }

  /** Before Teams has said where to post this, the join itself gives the address. */
  private async tellAddress(): Promise<void> {
    const { line } = this;
    if (line === undefined) return;
    const meetingUrl = asString(this.meetingLinks["notificationLinks"]);
    const soundUrl = asString(this.soundLinks["callLeg"]);
    await Promise.all([
      meetingUrl === "" ? undefined : this.askMeeting(meetingUrl, describeMeetingAddress(line)),
      soundUrl === "" ? undefined : line.post(soundUrl, describeSoundAddress(line.links)),
    ]);
  }

  private async sayGoodbye(line: CallLine): Promise<void> {
    const url = asString(this.meetingLinks["leave"]);
    if (url === "") return;
    await insistOnGoodbye(() => line.post(url, describeGoodbye(line.self)));
  }

  private close(): void {
    this.isOver = true;
    this.line?.close();
    this.line = undefined;
  }

  private end(): void {
    if (this.isOver) return;
    this.close();
    this.options.emit({ kind: "ended" });
  }

  private async receive(event: string, body: Record<string, unknown>): Promise<void> {
    if (this.isOver) return;
    if (event === "end" || event === "conversationEnd") {
      logCall(`Teams ended it, ${describeCodes(body)}`);
      this.end();
    }
    if (event === "rosterUpdate") this.updateMembers(body);
    if (event === "mediaRenegotiation") this.takeOffer(body);
    if (event === "acceptance") await this.accept(asRecord(body["callAcceptance"]));
    if (event === "mediaAnswer") await this.accept(asRecord(body["mediaAnswer"]));
  }

  private async accept(acceptance: Record<string, unknown>): Promise<void> {
    const { line } = this;
    const blob = asString(asRecord(acceptance["mediaContent"])["blob"]);
    if (blob !== "") {
      logCall("Teams answered the sound");
      this.options.emit({ kind: "answer", sdp: fromTeamsSdp(blob, this.ownSdp) });
    }
    const links = asRecord(acceptance["links"]);
    this.soundLinks = { ...this.soundLinks, ...links };
    if (acceptance["controllerName"] === "lobby") this.setWaiting(true);
    line?.keepAlive(Number(acceptance["callKeepAliveInterval"]) || undefined);
    const receiptUrl = asString(links["acknowledgement"]);
    if (receiptUrl === "" || line === undefined) return;
    const receipt = { callAcceptanceAcknowledgement: { links: line.links.accepted } };
    await line.post(receiptUrl, receipt).catch(() => undefined);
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
    const { emit, findPicture } = this.options;
    const before = findSelf(this.members);
    const options = {
      selfId: this.line?.self.id ?? "",
      selfEndpointId: this.line?.self.endpointId ?? "",
      findPicture,
    };
    const known = this.members;
    this.members = updateCallMembers(known, roster, options);
    this.noteRoster(describeRoster(roster, known, this.members, options));
    const self = findSelf(this.members);
    if (self !== undefined && self !== before) {
      if (isMutedAnew(self, before)) emit({ kind: "muted" });
      if (self.presence !== "gone") this.setWaiting(self.presence === "waiting");
    }
    emit({ kind: "people", people: listCallPeople(this.members) });
  }

  /** The same news over and over is only written down once. */
  private noteRoster(note: string): void {
    if (note === this.lastRosterNote) return;
    this.lastRosterNote = note;
    logCall(`people: ${note}`);
  }

  private setWaiting(isWaiting: boolean): void {
    if (isWaiting === this.isWaiting) return;
    this.isWaiting = isWaiting;
    logCall(isWaiting ? "waiting to be let in" : "let in");
    this.options.emit({ kind: "waiting", isWaiting });
  }
}
