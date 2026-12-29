// @effect-diagnostics nodeBuiltinImport:off
import type * as NodeHttp from "node:http";
import * as NodeHttps from "node:https";

import { createPinnedLookup, type PinnedAddress, resolvePublicAddress } from "./publicAddress.ts";

const TIMEOUT_MS = 6000;
const MAX_REDIRECTS = 4;
const USER_AGENT = "Mozilla/5.0 (compatible; Airdust link preview)";

const mayChangeSoon = (statusCode: number) =>
  statusCode === 408 || statusCode === 429 || statusCode >= 500;

interface FetchRules {
  readonly accept: string;
  readonly maxBytes: number;
  /** Whether an address may be visited, also one that another address leads to. */
  readonly mayVisit: (url: string) => boolean;
  /** Whether what came in so far says enough, so the rest is not downloaded. */
  readonly isEnough?: ((chunk: Buffer, size: number) => boolean) | undefined;
}

export interface FetchedFile {
  readonly url: string;
  readonly contentType: string;
  readonly bytes: Buffer;
}

/** A site that answered that it has nothing to show, unlike one that did not answer. */
type FetchAnswer = FetchedFile | "nothing" | undefined;
type Answer = FetchAnswer | { readonly location: string };

function readAnswer(
  res: NodeHttp.IncomingMessage,
  url: string,
  rules: FetchRules,
): Promise<Answer> {
  const { statusCode = 0, headers } = res;
  if (statusCode >= 300 && statusCode < 400 && headers.location !== undefined) {
    const location = URL.parse(headers.location, url)?.href;
    return Promise.resolve(location === undefined ? "nothing" : { location });
  }
  if (statusCode !== 200) {
    return Promise.resolve(mayChangeSoon(statusCode) ? undefined : "nothing");
  }
  const contentType = headers["content-type"] ?? "";
  return new Promise((resolve) => {
    const chunks: Array<Buffer> = [];
    let size = 0;
    const finish = () => resolve({ url, contentType, bytes: Buffer.concat(chunks) });
    res.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
      size += chunk.length;
      if (rules.isEnough?.(chunk, size) === true) finish();
      else if (size > rules.maxBytes) resolve(undefined);
    });
    res.on("end", finish);
    res.on("error", () => resolve(undefined));
  });
}

function ask(url: string, pinned: PinnedAddress, rules: FetchRules): Promise<Answer> {
  return new Promise((resolve) => {
    const req = NodeHttps.request(
      url,
      {
        agent: false,
        signal: AbortSignal.timeout(TIMEOUT_MS),
        lookup: createPinnedLookup(pinned),
        headers: { accept: rules.accept, "accept-encoding": "identity", "user-agent": USER_AGENT },
      },
      (res) => {
        void readAnswer(res, url, rules).then((answer) => {
          resolve(answer);
          req.destroy();
        });
      },
    );
    req.on("error", () => resolve(undefined));
    req.end();
  });
}

/** Downloads a file from the open internet, without cookies and never from the own network. */
export async function fetchPublicFile(address: string, rules: FetchRules): Promise<FetchAnswer> {
  let url = address;
  for (let step = 0; step <= MAX_REDIRECTS; step += 1) {
    if (!rules.mayVisit(url)) return undefined;
    const pinned = await resolvePublicAddress(new URL(url).hostname);
    if (pinned === null) return undefined;
    const answer = await ask(url, pinned, rules);
    if (typeof answer !== "object" || !("location" in answer)) return answer;
    url = answer.location;
  }
  return undefined;
}
