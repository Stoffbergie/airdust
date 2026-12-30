// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";

import type { CallEvent, CallRelay, ShowPictureInput, WantedPicture } from "@airdust/contracts";

import { asRecord, asString } from "../../jsonValue.ts";
import type { TeamsAuthSession } from "../teamsApi.ts";
import {
  describeGoodbye,
  describeJoin,
  describeMedia,
  describeMeetingAddress,
  describeMute,
  describeSoundAddress,
  OWN_PICTURE_MIDS,
} from "./callBodies.ts";
import { CallLine, type CallLineOptions } from "./CallLine.ts";
import { describeCodes, logCall, logCallFailure } from "./callLog.ts";
import { CallPictures } from "./callPictures.ts";
import { fetchCallRelays } from "./callRelays.ts";
import { CallRoster } from "./CallRoster.ts";
import { askSignedIn, isOfferRefused } from "./callService.ts";
import type { CallTarget, FoundCall } from "./callTarget.ts";
import { fromTeamsSdp } from "./fromTeamsSdp.ts";
import { insistOnGoodbye } from "./goodbye.ts";
import { readAcceptance, readOffer, type TeamsAcceptance, type TeamsOffer } from "./mediaNews.ts";
import { ENDINGS, NOT_COMING, type OutgoingCall } from "./OutgoingCall.ts";
import { OwnPictures } from "./ownPictures.ts";
import { toTeamsSdp } from "./toTeamsSdp.ts";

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
  private readonly roster = new CallRoster();
  /** Only when this calls a person, instead of going into a meeting. */
  private outgoing: OutgoingCall | undefined;
  private found: Promise<FoundCall> | undefined;
  /** Where to post what, as Teams last said for the meeting. */
  private meetingLinks: Record<string, unknown> = {};
  /** The same for the side of Teams that carries the sound. */
  private soundLinks: Record<string, unknown> = {};
  private ownSdp = "";
  private offered: TeamsOffer | undefined;
  private readonly pictures = new CallPictures({
    post: (request, isStop) => this.postPicture("applyChannelParameters", request, isStop),
    onChange: (pictures) => this.options.emit({ kind: "pictures", pictures }),
  });
  private readonly ownPictures = new OwnPictures({
    post: (link, body, isStop) => this.postPicture(link, body, isStop),
    requireAllowed: () => this.options.requireAllowed(),
  });
  private isMuted = true;
  private muteChanges = 0;
  private isWaiting = false;
  private isAnswered = false;
  private isForbidden = false;
  private isOver = false;

  constructor(options: TeamsCallOptions) {
    this.options = options;
  }

  /**
   * Finds the servers the sound can go through. The connection to Teams is opened and the call
   * found meanwhile, while the window gets its sound ready. `join` waits for that.
   */
  async prepare(target: CallTarget): Promise<Array<CallRelay>> {
    const { openSession } = this.options;
    const session = await openSession();
    logCall("signed in");
    if (this.isOver) throw new Error("The call was left");
    this.outgoing = target.outgoing;
    this.found = this.find(session, target);
    this.found.catch(() => undefined);
    const relays = await askSignedIn(openSession, fetchCallRelays).catch((error: unknown) => {
      this.close();
      throw error;
    });
    logCall("knows the relays");
    return relays;
  }

  private async find({ callService }: TeamsAuthSession, target: CallTarget): Promise<FoundCall> {
    const line = await this.openLine();
    if (this.isOver) throw new Error("The call was left");
    logCall("connected to Teams");
    return target.find({ line, callService, ask: (url, body) => this.askMeeting(url, body) });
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
    const { line, outgoing } = this;
    if (line === undefined || found === undefined) {
      throw new Error("The call was left");
    }
    this.ownSdp = sdp;
    const address = line.links.roster.rosterUpdate;
    const invitation = describeJoin(found, line, this.describeSound(sdp));
    try {
      await this.askMeeting(found.joinUrl, invitation, this.requireAllowed);
    } catch (error) {
      if (this.isForbidden || this.giveUpPictures(error)) return false;
      throw error;
    }
    logCall("Teams took the request to join");
    if (this.isOver) {
      await this.sayGoodbye(line);
      return false;
    }
    outgoing?.ring(() => this.hangUp({ kind: "failed", problem: "No answer" }));
    if (line.links.roster.rosterUpdate !== address) await this.tellAddress();
    return this.tellMuted().then(
      () => true,
      () => false,
    );
  }

  /** Sends what the window answered to the last offer of Teams. */
  async answer(sdp: string): Promise<void> {
    const { line, offered } = this;
    if (offered === undefined || line === undefined) return;
    this.offered = undefined;
    this.ownSdp = sdp;
    const mediaAnswer = { sender: line.self, mediaContent: this.describeSound(sdp) };
    try {
      await line.post(offered.answerUrl, { mediaAnswer }, this.requireAllowed);
    } catch (error) {
      if (!this.isForbidden) throw error;
      return;
    }
    this.pictures.takeLines(offered.blob);
  }

  /** Lets the others see whether this side is muted. */
  async mute(isMuted: boolean): Promise<void> {
    this.isMuted = isMuted;
    await this.tellMuted();
  }

  /** Has Teams send the pictures that are on screen, and nothing else. */
  watch(pictures: ReadonlyArray<WantedPicture>): void {
    this.pictures.watch(pictures);
  }

  /** Starts or stops showing the own camera or screen to the others. */
  show(picture: ShowPictureInput): Promise<void> {
    return this.ownPictures.show(picture);
  }

  /** Leaves the call and closes everything that was opened for it. */
  async leave(): Promise<void> {
    const { line, isOver } = this;
    if (!isOver) logCall("left");
    this.close();
    if (line !== undefined && !isOver) await this.sayGoodbye(line);
  }

  /** Leaves by itself, and has the window say so. */
  private hangUp(event: CallEvent): void {
    void this.leave().catch(() => undefined);
    this.options.emit(event);
  }

  /** Without what this holds back the call cannot go on, so the window ends it and says why. */
  private readonly requireAllowed = (): void => {
    if (this.isOver) throw new Error("The call was left");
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
    return describeMedia(toTeamsSdp(sdp, OWN_PICTURE_MIDS.screen), this.mediaLegId);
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
    await insistOnGoodbye(() =>
      line.post(url, describeGoodbye(line.self, this.outgoing?.isRinging)),
    );
  }

  private close(): void {
    this.isOver = true;
    this.outgoing?.stop();
    this.pictures.close();
    this.ownPictures.close();
    this.line?.close();
    this.line = undefined;
  }

  /** Someone who does not come ends a call to them, but not a meeting they were asked into. */
  private takeEnding(event: string, body: Record<string, unknown>): void {
    const problem = this.outgoing?.explainEnding(body);
    if (problem === undefined && event === NOT_COMING) return;
    logCall(`Teams ended it, ${describeCodes(body)}`);
    if (event !== NOT_COMING && !this.isAnswered && this.giveUpPictures(body)) return;
    if (problem !== undefined) return this.hangUp({ kind: "failed", problem });
    this.close();
    this.options.emit({ kind: "ended" });
  }

  /** Has the window offer sound only, when it can be the lines for pictures that Teams refuses. */
  private giveUpPictures(reason: unknown): boolean {
    if (!this.ownSdp.includes("m=video") || !isOfferRefused(reason)) return false;
    logCall("Teams does not take the offer with pictures");
    const leaving = this.outgoing === undefined ? this.close() : this.leave();
    void Promise.resolve(leaving).finally(() => this.options.emit({ kind: "refused" }));
    return true;
  }

  private async receive(event: string, body: Record<string, unknown>): Promise<void> {
    if (this.isOver) return;
    if (ENDINGS.has(event)) this.takeEnding(event, body);
    if (event === "rosterUpdate") this.updateMembers(body);
    if (event === "controlVideoStreaming") this.limitOwnPictures(body);
    if (event === "mediaRenegotiation") this.takeOffer(readOffer(body));
    if (event === "acceptance") await this.accept(readAcceptance(body["callAcceptance"]));
    if (event === "mediaAnswer") await this.accept(readAcceptance(body["mediaAnswer"]));
  }

  private async accept({ blob, links, ...rest }: TeamsAcceptance): Promise<void> {
    const { line } = this;
    if (blob !== "") {
      logCall("Teams answered the sound");
      this.isAnswered = true;
      this.options.emit({ kind: "answer", sdp: fromTeamsSdp(blob, this.ownSdp, "answer") });
    }
    this.soundLinks = { ...this.soundLinks, ...links };
    if (rest.isInLobby) this.setWaiting(true);
    line?.keepAlive(rest.keepAliveSeconds);
    if (blob !== "") this.pictures.takeLines(blob);
    const receiptUrl = asString(links["acknowledgement"]);
    if (receiptUrl === "" || line === undefined) return;
    const receipt = { callAcceptanceAcknowledgement: { links: line.links.accepted } };
    await line.post(receiptUrl, receipt).catch(() => undefined);
  }

  private takeOffer(offer: TeamsOffer | undefined): void {
    if (offer === undefined) return;
    this.offered = offer;
    this.options.emit({ kind: "offer", sdp: fromTeamsSdp(offer.blob, this.ownSdp, "offer") });
  }

  private updateMembers(news: Record<string, unknown>): void {
    const { emit, findPicture } = this.options;
    const change = this.roster.update(news, {
      selfId: this.line?.self.id ?? "",
      selfEndpointId: this.line?.self.endpointId ?? "",
      findPicture,
      isRinging: this.outgoing?.isRinging === true,
    });
    if (change?.isMutedAnew === true) emit({ kind: "muted" });
    if (change !== undefined && change.presence !== "gone") {
      this.setWaiting(change.presence === "waiting");
    }
    const people = this.roster.listPeople();
    emit({ kind: "people", people, hasViewers: this.roster.hasViewers() });
    this.pictures.follow(this.roster.members);
    if (this.outgoing?.isLeftAlone(people) === true) this.hangUp({ kind: "ended" });
  }

  private limitOwnPictures(body: Record<string, unknown>): void {
    const limits = this.ownPictures.readLimits(body, this.roster.self);
    if (limits !== undefined) this.options.emit(limits);
  }

  /** Ending a picture stays possible when Airdust may no longer send. */
  private async postPicture(link: string, body: Record<string, unknown>, isStop: boolean) {
    const url = asString(this.soundLinks[link]);
    if (url === "" || this.line === undefined) throw new Error("Teams does not take pictures yet");
    await this.line.post(url, body, () => {
      if (this.isOver) throw new Error("The call was left");
      if (!isStop) this.options.requireAllowed();
    });
  }

  private setWaiting(isWaiting: boolean): void {
    if (isWaiting === this.isWaiting) return;
    this.isWaiting = isWaiting;
    logCall(isWaiting ? "waiting to be let in" : "let in");
    this.options.emit({ kind: "waiting", isWaiting });
  }
}
