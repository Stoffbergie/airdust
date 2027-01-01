import { asRecord, asString } from "../../../formats/jsonValue.ts";

/** What Teams says when it takes the sound of this side. */
export interface TeamsAcceptance {
  /** The side of the connection that Teams describes, or nothing when that comes later. */
  readonly blob: string;
  /** Where to post what from now on. */
  readonly links: Record<string, unknown>;
  readonly isInLobby: boolean;
  readonly keepAliveSeconds: number | undefined;
}

/** A change of the connection that Teams wants an answer to. */
export interface TeamsOffer {
  readonly blob: string;
  readonly answerUrl: string;
}

function readBlob(message: Record<string, unknown>): string {
  return asString(asRecord(message["mediaContent"])["blob"]);
}

export function readAcceptance(message: unknown): TeamsAcceptance {
  const acceptance = asRecord(message);
  return {
    blob: readBlob(acceptance),
    links: asRecord(acceptance["links"]),
    isInLobby: acceptance["controllerName"] === "lobby",
    keepAliveSeconds: Number(acceptance["callKeepAliveInterval"]) || undefined,
  };
}

export function readOffer(body: Record<string, unknown>): TeamsOffer | undefined {
  const offer = asRecord(body["mediaNegotiation"] ?? body);
  const blob = readBlob(offer);
  const answerUrl = asString(asRecord(offer["links"])["mediaAnswer"]);
  return blob === "" || answerUrl === "" ? undefined : { blob, answerUrl };
}
