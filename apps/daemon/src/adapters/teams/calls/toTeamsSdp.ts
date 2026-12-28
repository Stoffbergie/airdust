// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";

import {
  isRejected,
  readDirection,
  readMid,
  readSdp,
  readValue,
  type SdpText,
  writeBundle,
  writeSdp,
} from "./sdpText.ts";

/** What the sound costs at most, and that silence is not sent at all. */
const OPUS_SETTINGS = [
  ["minptime", "10"],
  ["useinbandfec", "1"],
  ["usedtx", "1"],
  ["maxaveragebitrate", "40000"],
] as const;
const CANDIDATE_RE = /^a=candidate:\S+\s+\d+\s+\S+\s+\d+\s+(\S+)\s+(\d+)\s+typ\s+(\S+)/;
const CANDIDATE_NOISE_RE = /\s+(?:generation|network-id|network-cost)\s+\S+/g;
const HIDDEN_ADDRESS_RE = /\.(?:local|encrypted)$/i;
const BEST_CANDIDATES = ["relay", "srflx", "host"];
const TEAMS_TCP_KINDS: Readonly<Record<string, string>> = {
  active: "tcp-act",
  passive: "tcp-pass",
  so: "tcp-so",
};
/** Teams counts this many numbers for the sizes of one picture. */
const SIZES_RANGE = 100;
/** Lines Teams does not read, or that are written anew. */
const LEFT_OUT_RE = /^a=(?:rid|simulcast|rtcp-xr|ssrc|ssrc-group|rtcp-fb|extmap-allow-mixed)\b/;
/** The largest pictures this side takes, in blocks, blocks a second and hundredths of a frame. */
const VIDEO_LIMITS: Readonly<Record<string, string>> = {
  "main-video": "max-fs=8160;max-mbps=244800;max-fps=3000",
  "applicationsharing-video": "max-fs=8160;max-mbps=135000;max-fps=1500",
};
const EXTENSIONS = "http://www.webrtc.org/experiments/rtp-hdrext";

interface Candidate {
  readonly address: string;
  readonly port: string;
  readonly type: string;
}

function readCandidate(line: string): Candidate | undefined {
  const [, address, port, type] = CANDIDATE_RE.exec(line) ?? [];
  if (address === undefined || port === undefined || type === undefined) return undefined;
  return HIDDEN_ADDRESS_RE.test(address) ? undefined : { address, port, type };
}

/** The address that is written in front, which reaches the furthest. */
function pickCandidate({ media }: SdpText): Candidate | undefined {
  const candidates = media
    .flat()
    .map(readCandidate)
    .filter((candidate) => candidate !== undefined);
  for (const type of BEST_CANDIDATES) {
    const found = candidates.find((candidate) => candidate.type === type);
    if (found !== undefined) return found;
  }
  return candidates[0];
}

function writeCandidate(line: string): string {
  const plain = line.replaceAll(CANDIDATE_NOISE_RE, "");
  const kind = TEAMS_TCP_KINDS[/\s+tcptype\s+(\S+)/i.exec(plain)?.[1]?.toLowerCase() ?? ""];
  if (kind === undefined) return plain;
  return plain
    .replace(/\s+tcptype\s+\S+/i, "")
    .replace(/^(a=candidate:\S+\s+\d+\s+)tcp\b/i, `$1${kind}`);
}

function writeOpusSettings(line: string, opusId: string | undefined): string {
  const prefix = `a=fmtp:${opusId ?? "none"} `;
  if (!line.startsWith(prefix)) return line;
  const settings = new Map(
    line
      .slice(prefix.length)
      .split(";")
      .map((setting) => setting.trim().split("="))
      .filter((pair): pair is [string, string] => pair.length === 2),
  );
  for (const [name, value] of OPUS_SETTINGS) settings.set(name, value);
  return prefix + [...settings].map(([name, value]) => `${name}=${value}`).join(";");
}

/** Only the first form of H.264 says how large a picture may be, as Teams on the web does. */
function writeVideoSettings(line: string, h264Id: string | undefined, label: string): string {
  const plain = line.replace(/;sps-pps-idr-in-keyframe=\d/, "");
  if (h264Id === undefined || !plain.startsWith(`a=fmtp:${h264Id} `)) return plain;
  const raised = plain.replace(/profile-level-id=[\da-f]{6}/i, "profile-level-id=64001f");
  return `${raised};${VIDEO_LIMITS[label] ?? ""}`;
}

function findCodec(lines: ReadonlyArray<string>, name: string): string | undefined {
  const found = lines.map((line) => /^a=rtpmap:(\d+)\s+([^/\s]+)/.exec(line));
  return found.find((codec) => codec?.[2]?.toLowerCase() === name)?.[1];
}

/** Two extensions go with backslashes, one is said to be private, and one Teams does not take. */
function writeExtension(line: string): string | undefined {
  if (line.includes(`${EXTENSIONS}/playout-delay`)) return undefined;
  if (line.includes("video-layers-allocation00")) return `${line}-non-advertised`;
  const isBackslashed = /abs-send-time|transport-wide-cc-extensions-01/.test(line);
  return isBackslashed ? line.replaceAll("/", "\\") : line;
}

/** Says once for all codecs how to report what got lost, when they agree. */
function writeFeedback(lines: ReadonlyArray<string>): ReadonlyArray<string> {
  const said = lines.filter((line) => line.startsWith("a=rtcp-fb:"));
  return [...new Set(said.map((line) => line.replace(/^(a=rtcp-fb:)\S+/, "$1*")))];
}

/** Which numbers the packets of a line carry. */
function writeSources(lines: ReadonlyArray<string>): ReadonlyArray<string> {
  const isSound = lines[0]?.startsWith("m=audio ") === true;
  if (!isSound && readDirection(lines) === "recvonly") {
    return ["a=x-ssrc-range:1-1", "a=ssrc:1 cname:airdust"];
  }
  if (lines.some((line) => line.startsWith("a=simulcast:"))) {
    const first = NodeCrypto.randomInt(1, 2 ** 31);
    const range = `a=x-ssrc-range:${first}-${first + SIZES_RANGE - 1}`;
    return [range, `a=ssrc:${first} fake_attribute:fake_value`];
  }
  const own = lines
    .filter((line) => /^a=ssrc(?:-group)?:/.test(line))
    .map((line) => line.replace(/ msid:(\S+) \S+$/, ` msid:$1 ${readMid(lines)}`));
  const first = /^\d+/.exec(readValue(own, "a=ssrc:") ?? "")?.[0];
  return first === undefined ? [] : [`a=x-ssrc-range:${first}-${first}`, ...own];
}

function nameLine(lines: ReadonlyArray<string>, screenMid: string): string {
  if (lines[0]?.startsWith("m=audio ") === true) return "main-audio";
  if (lines[0]?.startsWith("m=application ") === true) return "data";
  return readMid(lines) === screenMid ? "applicationsharing-video" : "main-video";
}

const REJECTED: Readonly<Record<string, string>> = {
  "main-audio": "m=audio 0 RTP/SAVP 0",
  data: "m=x-data 0 RTP/SAVP 127",
};

function writeLine(lines: ReadonlyArray<string>, label: string, candidate?: Candidate) {
  if (isRejected(lines)) {
    const header = REJECTED[label] ?? "m=video 0 RTP/SAVP 34";
    return [header, `a=mid:${readMid(lines)}`, `a=label:${label}`];
  }
  const [header = "", ...rest] = lines;
  const [kind, ownPort, , ...codecs] = header.split(" ");
  const port = candidate?.port ?? ownPort ?? "9";
  const [opusId, h264Id] = [findCodec(rest, "opus"), findCodec(rest, "h264")];
  const written = rest.map((line) => {
    if (LEFT_OUT_RE.test(line)) return undefined;
    if (line.startsWith("a=candidate:")) {
      return readCandidate(line) === undefined ? undefined : writeCandidate(line);
    }
    if (line.startsWith("a=rtcp:")) return `a=rtcp:${port}`;
    if (line.startsWith("a=extmap:")) return writeExtension(line);
    if (line.startsWith("c=") && candidate !== undefined) {
      return `c=IN ${candidate.address.includes(":") ? "IP6" : "IP4"} ${candidate.address}`;
    }
    return writeOpusSettings(writeVideoSettings(line, h264Id, label), opusId);
  });
  const feedback = label === "main-audio" ? "recv:dsh" : "send:src recv:src,vc";
  return [
    [kind, port, "RTP/SAVP", ...codecs].join(" "),
    ...written.filter((line) => line !== undefined),
    ...writeFeedback(lines),
    `a=x-signaling-fb:* x-message app ${feedback}`,
    ...writeSources(lines),
    `a=label:${label}`,
  ];
}

/**
 * Turns what the browser describes into what Teams calls `application/sdp-ngc-1.0`. `screenMid` is
 * the line for a shared screen.
 */
export function toTeamsSdp(sdp: string, screenMid: string): string {
  const own = readSdp(sdp);
  const candidate = pickCandidate(own);
  const media = own.media.map((lines) => writeLine(lines, nameLine(lines, screenMid), candidate));
  const session = own.session.filter((line) => !/^(?:t=|b=|a=(?:group|msid-semantic))/.test(line));
  const head = session.filter((line) => !line.startsWith("a="));
  const attributes = session.filter((line) => line.startsWith("a="));
  const shared = ["b=CT:4000", "t=0 0", ...attributes, "a=msid-semantic: WMS *"];
  return writeSdp({ session: [...head, ...shared, writeBundle(media)], media });
}
