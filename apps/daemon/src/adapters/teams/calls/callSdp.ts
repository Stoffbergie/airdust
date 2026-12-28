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
const DIRECTIONS = new Set(["a=sendrecv", "a=sendonly", "a=recvonly", "a=inactive"]);

interface Candidate {
  readonly address: string;
  readonly port: string;
  readonly type: string;
}

interface Description {
  readonly session: Array<string>;
  readonly media: Array<Array<string>>;
}

function readDescription(sdp: string): Description {
  const session: Array<string> = [];
  const media: Array<Array<string>> = [];
  for (const line of sdp.split(/\r?\n/).filter((text) => text.length > 0)) {
    if (line.startsWith("m=")) media.push([line]);
    else (media.at(-1) ?? session).push(line);
  }
  return { session, media };
}

function writeDescription({ session, media }: Description): string {
  return `${[...session, ...media.flat()].join("\r\n")}\r\n`;
}

function readValue(lines: ReadonlyArray<string>, prefix: string): string | undefined {
  return lines
    .find((line) => line.startsWith(prefix))
    ?.slice(prefix.length)
    .trim();
}

function readCandidate(line: string): Candidate | undefined {
  const [, address, port, type] = CANDIDATE_RE.exec(line) ?? [];
  if (address === undefined || port === undefined || type === undefined) return undefined;
  return HIDDEN_ADDRESS_RE.test(address) ? undefined : { address, port, type };
}

/** The address that is written in front, which reaches the furthest. */
function pickCandidate(lines: ReadonlyArray<string>): Candidate | undefined {
  const candidates = lines.map(readCandidate).filter((candidate) => candidate !== undefined);
  for (const type of BEST_CANDIDATES) {
    const found = candidates.find((candidate) => candidate.type === type);
    if (found !== undefined) return found;
  }
  return candidates[0];
}

function toTeamsCandidate(line: string): string {
  const plain = line.replaceAll(CANDIDATE_NOISE_RE, "");
  const kind = TEAMS_TCP_KINDS[/\s+tcptype\s+(\S+)/i.exec(plain)?.[1]?.toLowerCase() ?? ""];
  if (kind === undefined) return plain;
  return plain
    .replace(/\s+tcptype\s+\S+/i, "")
    .replace(/^(a=candidate:\S+\s+\d+\s+)tcp\b/i, `$1${kind}`);
}

function fromTeamsCandidate(line: string): string {
  const [, start, teamsKind, rest] =
    /^(a=candidate:\S+\s+\d+\s+)(tcp-\w+)(\s+.*)$/i.exec(line) ?? [];
  const kind = Object.keys(TEAMS_TCP_KINDS).find(
    (name) => TEAMS_TCP_KINDS[name] === teamsKind?.toLowerCase(),
  );
  return kind === undefined ? line : `${start}tcp${rest} tcptype ${kind}`;
}

function setOpusSettings(lines: Array<string>): Array<string> {
  const opusId = lines
    .map((line) => /^a=rtpmap:(\d+)\s+opus\//i.exec(line)?.[1])
    .find((id) => id !== undefined);
  if (opusId === undefined) return lines;
  const prefix = `a=fmtp:${opusId} `;
  const settings = new Map(
    (readValue(lines, prefix) ?? "")
      .split(";")
      .map((setting) => setting.trim().split("="))
      .filter((pair): pair is [string, string] => pair.length === 2),
  );
  for (const [name, value] of OPUS_SETTINGS) settings.set(name, value);
  const written = [...settings].map(([name, value]) => `${name}=${value}`).join(";");
  return [...lines.filter((line) => !line.startsWith(prefix)), `${prefix}${written}`];
}

/** Writes the sound of an offer or answer the way Teams reads it. */
function toTeamsSound(lines: ReadonlyArray<string>, fingerprint: string | undefined) {
  const candidate = pickCandidate(lines);
  const [header = "", ...rest] = lines;
  const [kind, ownPort, , ...codecs] = header.split(" ");
  const port = candidate?.port ?? ownPort ?? "9";
  const ssrc = /^(\d+)/.exec(readValue(lines, "a=ssrc:") ?? "")?.[1];
  const written = rest
    .filter((line) => !line.startsWith("a=candidate:") || readCandidate(line) !== undefined)
    .map((line) => {
      if (line.startsWith("a=candidate:")) return toTeamsCandidate(line);
      if (line.startsWith("a=rtcp:")) return `a=rtcp:${port}`;
      if (line.startsWith("c=") && candidate !== undefined) {
        return `c=IN ${candidate.address.includes(":") ? "IP6" : "IP4"} ${candidate.address}`;
      }
      return line;
    });
  if (fingerprint !== undefined && readValue(written, "a=fingerprint:") === undefined) {
    written.push(`a=fingerprint:${fingerprint}`);
  }
  return [
    [kind, port, "RTP/SAVP", ...codecs].join(" "),
    ...setOpusSettings(written),
    "a=label:main-audio",
    "a=x-signaling-fb:* x-message app recv:dsh",
    ...(ssrc === undefined ? [] : [`a=x-ssrc-range:${ssrc}-${ssrc}`]),
  ];
}

/** Turns what the browser describes into what Teams calls `application/sdp-ngc-1.0`. */
export function toTeamsSdp(sdp: string): string {
  const { session, media } = readDescription(sdp);
  const fingerprint = readValue(session, "a=fingerprint:");
  return writeDescription({
    session: session.filter((line) => !line.startsWith("a=fingerprint:")),
    media: media.map((lines) =>
      lines[0]?.startsWith("m=audio ") ? toTeamsSound(lines, fingerprint) : [...lines],
    ),
  });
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

function fromTeamsLine(line: string, extensions: ReadonlyMap<string, string>): string | undefined {
  if (line.startsWith("a=candidate:")) return fromTeamsCandidate(line);
  if (line.startsWith("a=x-candidates-ipv6:")) {
    return fromTeamsCandidate(line.replace("a=x-candidates-ipv6:", "a=candidate:"));
  }
  if (line.startsWith("a=extmap:")) {
    const name = line.split(/\s+/)[1]?.replaceAll("\\", "/") ?? "";
    const id = extensions.get(name);
    return id === undefined ? undefined : `a=extmap:${id} ${name}`;
  }
  return /^a=(?:x-|cryptoscale:)/.test(line) ? undefined : line;
}

function fromTeamsMedia(
  lines: ReadonlyArray<string>,
  own: ReadonlyArray<string>,
  fallbackId: string,
): Array<string> {
  const extensions = readExtensions(own);
  const written = lines
    .map((line) => fromTeamsLine(line, extensions))
    .filter((line) => line !== undefined);
  const [kind = "", port, , ...codecs] = (written[0] ?? "").split(" ");
  written[0] = [kind, port, "UDP/TLS/RTP/SAVPF", ...codecs].join(" ");
  if (readValue(written, "a=mid:") === undefined) {
    written.push(`a=mid:${readValue(own, "a=mid:") ?? fallbackId}`);
  }
  if (port === "0") {
    if (!written.some((line) => DIRECTIONS.has(line))) written.push("a=inactive");
    return written;
  }
  const ssrc = /^\d+/.exec(readValue(lines, "a=x-ssrc-range:") ?? "")?.[0];
  if (ssrc !== undefined && readValue(written, "a=ssrc:") === undefined) {
    const name = `${kind.slice(2)}-${ssrc}`;
    written.push(`a=ssrc:${ssrc} cname:${name}`, `a=ssrc:${ssrc} msid:${name} ${name}`);
  }
  return written;
}

/** Turns what Teams answers into what the browser reads. `ownSdp` is what the browser offered. */
export function fromTeamsSdp(teamsSdp: string, ownSdp: string): string {
  const own = readDescription(ownSdp);
  const { session, media } = readDescription(teamsSdp);
  const written = media.map((lines, index) =>
    fromTeamsMedia(lines, own.media[index] ?? [], String(index)),
  );
  const openIds = written
    .filter((lines) => !/^m=\S+ 0 /.test(lines[0] ?? ""))
    .map((lines) => readValue(lines, "a=mid:") ?? "");
  const kept = session.filter((line) => !/^a=(?:x-|group:BUNDLE)/.test(line));
  if (openIds.length > 0) kept.push(`a=group:BUNDLE ${openIds.join(" ")}`);
  return writeDescription({ session: kept, media: written });
}
