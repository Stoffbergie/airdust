import {
  isRejected,
  readDirection,
  readMid,
  readSdp,
  readValue,
  setDirection,
  writeBundle,
  writeSdp,
} from "./sdpText.ts";

const TCP_KINDS: Readonly<Record<string, string>> = {
  "tcp-act": "active",
  "tcp-pass": "passive",
  "tcp-so": "so",
};
/** The codecs both sides know. Teams also names a few of its own. */
const CODEC_RE = /^(?:opus|g722|pcm[ua]|cn|telephone-event|h264|av1|rtx)$/i;
/** PCMU, PCMA and G.722, whose numbers are the same everywhere and need no line of their own. */
const FIXED_SOUND_PAYLOADS = new Set(["0", "8", "9"]);
/** Starts a camera near its full size, instead of growing towards it for half a minute. */
const START_KBITS = 1500;
/** The smallest level of H.264, in hex, that fits a picture of so many blocks. */
const LEVELS = [
  [1620, "1e"],
  [3600, "1f"],
  [8192, "28"],
] as const;
/** Addresses of the first line, which all others share. Port 1234 stands for no address at all. */
const OWN_CANDIDATE_RE = /^a=(?:candidate|x-candidates?-ipv6):\S+ 1 (?!.* 1234 typ host)/;
/** What Teams writes for itself, or that the browser gets in its own words. */
const LEFT_OUT_RE =
  /^(?:b=|a=(?:x-|label:|crypto:|cryptoscale:|mid:|candidate:|ssrc:|ssrc-group:|rtcp-mux$|rtcp-fb:\S+ x-message))/;
const SHARED = ["a=setup:", "a=ice-ufrag:", "a=ice-pwd:", "a=fingerprint:"];

/** What a line of Teams is for. */
type LineKind = "sound" | "camera" | "screen" | "data";

/** A line of Teams with the number of the stream it carries, which pictures are asked for by. */
export interface TeamsLine {
  readonly mid: string;
  readonly kind: LineKind;
  readonly streamId: number | undefined;
  /** Whether something can come in over it. */
  readonly isSending: boolean;
}

function readKind(lines: ReadonlyArray<string>): LineKind {
  const label = readValue(lines, "a=label:");
  if (label === "data" || !/^m=(?:audio|video) /.test(lines[0] ?? "")) return "data";
  if (label === "applicationsharing-video") return "screen";
  return lines[0]?.startsWith("m=audio ") === true ? "sound" : "camera";
}

/** Reads which stream each line carries, in the order of the lines. */
export function readTeamsLines(teamsSdp: string): ReadonlyArray<TeamsLine> {
  return readSdp(teamsSdp).media.map((lines, index) => {
    const streamId = readValue(lines, "a=x-source-streamid:");
    return {
      mid: readMid(lines) || String(index),
      kind: readKind(lines),
      streamId: streamId === undefined ? undefined : Number(streamId),
      isSending: !isRejected(lines) && readDirection(lines).startsWith("send"),
    };
  });
}

function writeCandidate(line: string): string {
  const plain = line.replace(/^a=x-candidates?-ipv6:/, "a=candidate:").replace(/\s+MTURNID.*$/, "");
  const [, start, kind, rest] = /^(a=candidate:\S+\s+\d+\s+)(tcp-\w+)(\s.*)$/i.exec(plain) ?? [];
  const tcpType = TCP_KINDS[kind?.toLowerCase() ?? ""];
  return tcpType === undefined ? plain : `${start}tcp${rest} tcptype ${tcpType}`;
}

/** Header extensions keep the number the browser gave them, and those it never offered go. */
function readExtensions(lines: ReadonlyArray<string>): Map<string, string> {
  const extensions = new Map<string, string>();
  for (const line of lines) {
    const [, id, name] = /^a=extmap:(\d+)\S*\s+(\S+)/.exec(line) ?? [];
    if (id !== undefined && name !== undefined) extensions.set(name, id);
  }
  return extensions;
}

function writeExtension(line: string, own: ReadonlyArray<string> | undefined): string | undefined {
  const [head = "", written = ""] = line.split(/\s+/);
  const name = written.replaceAll("\\", "/").replace("-non-advertised", "");
  if (own === undefined) return `${head} ${name}`;
  const id = readExtensions(own).get(name);
  return id === undefined ? undefined : `a=extmap:${id} ${name}`;
}

const PROFILE_RE = /(profile-level-id=)([\da-f]{4})([\da-f]{2})/i;

/**
 * Teams names a level too low for the size it takes, which would hold back the encoder. It also
 * names the profile it was told, which can be another than the browser offered under that number.
 */
function writeVideoSettings(line: string, own: ReadonlyArray<string> = []): string {
  if (!line.includes("profile-level-id=")) return line.replace(/;rtx-time=\d+/, "");
  const blocks = Number(/max-fs=(\d+)/.exec(line)?.[1] ?? 0);
  const level = LEVELS.find(([most]) => blocks <= most)?.[1] ?? "28";
  const ownSettings = readValue(own, line.slice(0, line.indexOf(" ") + 1)) ?? "";
  const ownProfile = PROFILE_RE.exec(ownSettings)?.[2];
  const raised = line.replace(PROFILE_RE, (_, start, profile, now) => {
    const isEnough = Number.parseInt(now, 16) >= Number.parseInt(level, 16);
    return `${start}${ownProfile ?? profile}${isEnough ? now : level}`;
  });
  return `${raised};x-google-start-bitrate=${START_KBITS}`;
}

/** The codecs to go on with. What only repairs a codec that goes, goes as well. */
function listCodecs(
  lines: ReadonlyArray<string>,
  payloads: ReadonlyArray<string>,
): ReadonlySet<string> {
  const known = lines.map((line) => /^a=rtpmap:(\d+)\s+([^/\s]+)/.exec(line) ?? []);
  const ids = new Set(
    known.flatMap(([, id, name = ""]) => (id !== undefined && CODEC_RE.test(name) ? [id] : [])),
  );
  for (const line of lines) {
    const [, id, repairedId] = /^a=fmtp:(\d+) .*\bapt=(\d+)/.exec(line) ?? [];
    if (id !== undefined && repairedId !== undefined && !ids.has(repairedId)) ids.delete(id);
  }
  const mapped = new Set(known.map(([, id]) => id));
  const fixed = payloads.filter((id) => FIXED_SOUND_PAYLOADS.has(id) && !mapped.has(id));
  return new Set([...ids, ...fixed]);
}

/** Which numbers the packets of a line carry, with those that are sent again. */
function writeSources(lines: ReadonlyArray<string>, kind: LineKind): ReadonlyArray<string> {
  const group = /^FID (\d+) (\d+)/.exec(readValue(lines, "a=ssrc-group:") ?? "");
  const first = group?.[1] ?? /^\d+/.exec(readValue(lines, "a=x-ssrc-range:") ?? "")?.[0];
  if (first === undefined || first === "1") return [];
  const name = `${kind}-${first}`;
  const again = group?.[2];
  const sources = [first, ...(again === undefined ? [] : [again])].flatMap((id) => [
    `a=ssrc:${id} cname:${name}`,
    `a=ssrc:${id} msid:${name} ${name}`,
  ]);
  return again === undefined ? sources : [...sources, `a=ssrc-group:FID ${first} ${again}`];
}

/** Takes the sizes a camera was offered in, which Teams takes without saying so. */
function writeSizes(own: ReadonlyArray<string>): ReadonlyArray<string> {
  const sizes = readValue(own, "a=simulcast:send ");
  if (sizes === undefined) return [];
  return [...sizes.split(";").map((rid) => `a=rid:${rid} recv`), `a=simulcast:recv ${sizes}`];
}

/** An answer cannot send where nothing was asked for, though Teams leaves that unsaid. */
function readAnswerDirection(lines: ReadonlyArray<string>, own: ReadonlyArray<string>): string {
  const direction = readDirection(lines);
  if (direction !== "sendrecv") return direction;
  const asked = readDirection(own);
  if (asked === "recvonly") return "sendonly";
  return asked === "sendonly" ? "recvonly" : asked;
}

function writeRejected(kind: LineKind, mid: string): Array<string> {
  if (kind === "data") {
    return ["m=application 0 UDP/DTLS/SCTP webrtc-datachannel", "c=IN IP4 0.0.0.0", `a=mid:${mid}`];
  }
  const header = kind === "sound" ? "m=audio 0" : "m=video 0";
  const payload = kind === "sound" ? "0" : "34";
  return [
    `${header} UDP/TLS/RTP/SAVPF ${payload}`,
    "c=IN IP4 0.0.0.0",
    `a=mid:${mid}`,
    "a=inactive",
  ];
}

type SdpType = "answer" | "offer";

interface LinePlace {
  readonly type: SdpType;
  readonly line: TeamsLine;
  readonly own: ReadonlyArray<string> | undefined;
  /** What every line shares, but Teams may write only once. */
  readonly shared: ReadonlyArray<string>;
}

function writeLine(
  lines: ReadonlyArray<string>,
  { type, line, own, shared }: LinePlace,
): Array<string> {
  if (line.kind === "data" || isRejected(lines)) return writeRejected(line.kind, line.mid);
  const [kind, port, , ...payloads] = (lines[0] ?? "").split(" ");
  const codecs = listCodecs(lines, kind === "m=audio" ? payloads : []);
  const written = lines.slice(1).map((text) => {
    const codec = /^a=(?:rtpmap|fmtp|rtcp-fb):(\d+) /.exec(text)?.[1];
    if (LEFT_OUT_RE.test(text) || (codec !== undefined && !codecs.has(codec))) return undefined;
    if (text.startsWith("a=extmap:")) return writeExtension(text, own);
    return text.startsWith("a=fmtp:") ? writeVideoSettings(text, own) : text;
  });
  const kept = written.filter((text) => text !== undefined);
  const missing = shared.filter(
    (text) => readValue(kept, text.slice(0, text.indexOf(":"))) === undefined,
  );
  const media = [
    [kind, port, "UDP/TLS/RTP/SAVPF", ...payloads.filter((id) => codecs.has(id))].join(" "),
    ...(readValue(kept, "c=") === undefined ? ["c=IN IP4 0.0.0.0"] : []),
    ...kept,
    ...missing,
    `a=mid:${line.mid}`,
    "a=rtcp-mux",
    ...writeSources(lines, line.kind),
  ];
  if (own === undefined) return setDirection(media, readDirection(lines));
  const direction = type === "answer" ? readAnswerDirection(lines, own) : readDirection(lines);
  return setDirection([...media, ...writeSizes(own)], direction);
}

/**
 * Turns what Teams describes into what the browser reads. `ownSdp` is what the browser offered when
 * this is the answer to it, or what it described last when Teams changes the connection.
 */
export function fromTeamsSdp(teamsSdp: string, ownSdp: string, type: SdpType): string {
  const own = readSdp(ownSdp).media;
  const { session, media } = readSdp(teamsSdp);
  const everything = [...media.flat(), ...session];
  const shared = SHARED.flatMap((prefix) => {
    const value = readValue(everything, prefix);
    return value === undefined ? [] : [`${prefix}${value}`];
  });
  const teamsLines = readTeamsLines(teamsSdp);
  const written = media.flatMap((lines, index) => {
    const line = teamsLines[index];
    return line === undefined ? [] : [writeLine(lines, { type, line, own: own[index], shared })];
  });
  const candidates = (media[0] ?? []).filter((line) => OWN_CANDIDATE_RE.test(line));
  written[0]?.push(...candidates.map(writeCandidate));
  const head = session.filter((line) => /^(?:v|o|s|t)=/.test(line));
  return writeSdp({
    session: [...head, "a=msid-semantic: WMS *", writeBundle(written)],
    media: written,
  });
}
