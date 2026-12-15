export interface ToNgcSdpOptions {
  readonly sdp: string;
  readonly audioOnly?: boolean;
}

interface SdpSection {
  readonly kind: "session" | string;
  readonly lines: Array<string>;
}

interface ParsedCandidate {
  readonly ip: string;
  readonly port: number;
  readonly type: string;
}

const AUDIO_CODEC_PRIORITY = ["RED", "OPUS"];
const HARDWARE_VIDEO_PRIORITY = ["H264", "H265", "HEVC", "AV1", "VP9", "VP8"];
const TCP_JSEP_TO_MS: Readonly<Record<string, string>> = {
  active: "tcp-act",
  passive: "tcp-pass",
  so: "tcp-so",
};
const TCP_MS_TO_JSEP: Readonly<Record<string, string>> = {
  "tcp-act": "active",
  "tcp-pass": "passive",
  "tcp-so": "so",
};

function splitSections(sdp: string): Array<SdpSection> {
  const rawLines = sdp
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((line) => line.length > 0);
  const sections: Array<SdpSection> = [{ kind: "session", lines: [] }];

  for (const line of rawLines) {
    if (line.startsWith("m=")) {
      const kind = line.slice(2).split(" ")[0] ?? "unknown";
      sections.push({ kind, lines: [line] });
    } else {
      sections[sections.length - 1]?.lines.push(line);
    }
  }
  return sections;
}

function joinSections(sections: ReadonlyArray<SdpSection>): string {
  const lines: Array<string> = [];
  for (const section of sections) {
    for (const line of section.lines) {
      lines.push(line);
    }
  }
  return `${lines.join("\r\n")}\r\n`;
}

function extractRtpMap(lines: ReadonlyArray<string>): Map<string, string> {
  const codecs = new Map<string, string>();
  for (const line of lines) {
    const match = /^a=rtpmap:(\d+)\s+([A-Za-z0-9_-]+)\//.exec(line);
    if (match?.[1] && match[2]) {
      codecs.set(match[1], match[2].toUpperCase());
    }
  }
  return codecs;
}

function extractRtxAssoc(lines: ReadonlyArray<string>): Map<string, string> {
  const assoc = new Map<string, string>();
  for (const line of lines) {
    const match = /^a=fmtp:(\d+)\s+.*apt=(\d+)/.exec(line);
    if (match?.[1] && match[2]) {
      assoc.set(match[1], match[2]);
    }
  }
  return assoc;
}

function reorderAudioPayloads(section: SdpSection): void {
  const header = section.lines[0];
  if (!header || !header.startsWith("m=audio ")) return;
  const parts = header.split(" ");
  if (parts.length < 4) return;

  const prefix = parts.slice(0, 3);
  const payloads = parts.slice(3);
  const codecs = extractRtpMap(section.lines);

  const rankOf = (pt: string): number => {
    const codec = codecs.get(pt);
    if (!codec) return AUDIO_CODEC_PRIORITY.length;
    const idx = AUDIO_CODEC_PRIORITY.indexOf(codec);
    return idx >= 0 ? idx : AUDIO_CODEC_PRIORITY.length;
  };

  const sorted = [...payloads].sort((a, b) => rankOf(a) - rankOf(b));
  section.lines[0] = [...prefix, ...sorted].join(" ");
}

function ensureOpusCapabilities(section: SdpSection): void {
  const codecs = extractRtpMap(section.lines);
  const required: ReadonlyArray<readonly [string, string]> = [
    ["minptime", "10"],
    ["useinbandfec", "1"],
    ["usedtx", "1"],
    ["maxaveragebitrate", "40000"],
  ];
  for (const [pt, codec] of codecs) {
    if (codec !== "OPUS") continue;
    const fmtpPrefix = `a=fmtp:${pt} `;
    const idx = section.lines.findIndex((line) => line.startsWith(fmtpPrefix));
    if (idx < 0) {
      section.lines.push(`${fmtpPrefix}${required.map(([k, v]) => `${k}=${v}`).join(";")}`);
      continue;
    }
    const existing = section.lines[idx] ?? "";
    const parsed = new Map<string, string>();
    for (const part of existing.slice(fmtpPrefix.length).split(";")) {
      const trimmed = part.trim();
      const eq = trimmed.indexOf("=");
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim().toLowerCase();
      const value = trimmed.slice(eq + 1).trim();
      parsed.set(key, value);
    }
    for (const [key, value] of required) {
      parsed.set(key, value);
    }
    section.lines[idx] = `${fmtpPrefix}${Array.from(parsed.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join(";")}`;
  }
}

function reorderVideoPayloads(section: SdpSection): void {
  const header = section.lines[0];
  if (!header || !header.startsWith("m=video ")) return;
  const parts = header.split(" ");
  if (parts.length < 4) return;

  const prefix = parts.slice(0, 3);
  const payloads = parts.slice(3);
  const codecs = extractRtpMap(section.lines);
  const rtxAssoc = extractRtxAssoc(section.lines);

  const rankOf = (pt: string): number => {
    const codec = codecs.get(pt);
    if (codec === "RTX") {
      const primary = rtxAssoc.get(pt);
      const primaryCodec = primary ? codecs.get(primary) : undefined;
      const primaryRank = primaryCodec ? HARDWARE_VIDEO_PRIORITY.indexOf(primaryCodec) : -1;
      return primaryRank >= 0 ? primaryRank * 2 + 1 : 99;
    }
    if (!codec) return 100;
    const idx = HARDWARE_VIDEO_PRIORITY.indexOf(codec);
    return idx >= 0 ? idx * 2 : 98;
  };

  const sorted = [...payloads].sort((a, b) => rankOf(a) - rankOf(b));
  section.lines[0] = [...prefix, ...sorted].join(" ");
}

function ensureH264Capabilities(section: SdpSection): void {
  const codecs = extractRtpMap(section.lines);
  for (const [pt, codec] of codecs) {
    if (codec !== "H264") continue;
    const fmtpPrefix = `a=fmtp:${pt} `;
    const idx = section.lines.findIndex((line) => line.startsWith(fmtpPrefix));
    const defaults: ReadonlyArray<readonly [string, string]> = [
      ["level-asymmetry-allowed", "1"],
      ["packetization-mode", "1"],
      ["profile-level-id", "42C02A"],
      ["max-fs", "3600"],
      ["max-mbps", "108000"],
      ["max-br", "2000"],
      ["max-fps", "3000"],
    ];
    if (idx < 0) {
      section.lines.push(`${fmtpPrefix}${defaults.map(([k, v]) => `${k}=${v}`).join(";")}`);
      continue;
    }
    const existing = section.lines[idx] ?? "";
    const parsed = new Map<string, string>();
    for (const part of existing.slice(fmtpPrefix.length).split(";")) {
      const trimmed = part.trim();
      const eq = trimmed.indexOf("=");
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim().toLowerCase();
      const value = trimmed.slice(eq + 1).trim();
      if (key === "sps-pps-idr-in-keyframe") continue;
      parsed.set(key, value);
    }
    parsed.set("profile-level-id", "42C02A");
    for (const [key, value] of defaults) {
      if (!parsed.has(key)) parsed.set(key, value);
    }
    section.lines[idx] = `${fmtpPrefix}${Array.from(parsed.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join(";")}`;
  }
}

function extractPrimarySsrc(lines: ReadonlyArray<string>): number | null {
  for (const line of lines) {
    const match = /^a=ssrc:(\d+)\s+/.exec(line);
    if (match?.[1]) {
      const parsed = Number(match[1]);
      if (Number.isSafeInteger(parsed) && parsed > 0) return parsed;
    }
  }
  return null;
}

function extractMid(lines: ReadonlyArray<string>): string | null {
  for (const line of lines) {
    if (line.startsWith("a=mid:")) return line.slice(6).trim();
  }
  return null;
}

function extractLabel(lines: ReadonlyArray<string>): string | null {
  for (const line of lines) {
    if (line.startsWith("a=label:")) return line.slice(8).trim();
  }
  return null;
}

const CANDIDATE_LINE_RE = /^a=candidate:\S+\s+\d+\s+\S+\s+\d+\s+(\S+)\s+(\d+)\s+typ\s+(\S+)/;

function isMdnsAddress(ip: string): boolean {
  const lower = ip.toLowerCase();
  return lower.endsWith(".local") || lower.endsWith(".encrypted");
}

function isMdnsCandidate(line: string): boolean {
  const match = CANDIDATE_LINE_RE.exec(line);
  return match?.[1] ? isMdnsAddress(match[1]) : false;
}

function normalizeExtmapUri(uri: string): string {
  return uri.replace(/\\/g, "/");
}

function extractOfferExtmaps(lines: ReadonlyArray<string>): Map<string, string> {
  const uriToId = new Map<string, string>();
  for (const line of lines) {
    const match = /^a=extmap:(\d+)(?:\/\S+)?\s+(\S+)/.exec(line);
    if (match?.[1] && match[2]) {
      uriToId.set(normalizeExtmapUri(match[2]), match[1]);
    }
  }
  return uriToId;
}

function rewriteAnswerExtmap(
  line: string,
  offerExtmaps: ReadonlyMap<string, string> | null,
): string | null {
  const match = /^a=extmap:(\d+)(\/\S+)?\s+(\S+)(.*)$/.exec(line);
  if (!match?.[1] || !match[3]) return line;
  const dir = match[2] ?? "";
  const normalizedUri = normalizeExtmapUri(match[3]);
  const rest = match[4] ?? "";
  if (offerExtmaps !== null) {
    const offeredId = offerExtmaps.get(normalizedUri);
    if (offeredId === undefined) return null;
    return `a=extmap:${offeredId}${dir} ${normalizedUri}${rest}`;
  }
  return `a=extmap:${match[1]}${dir} ${normalizedUri}${rest}`;
}

function parseCandidateLine(line: string): ParsedCandidate | null {
  const match = CANDIDATE_LINE_RE.exec(line);
  if (!match?.[1] || !match[2] || !match[3]) return null;
  const ip = match[1];
  const port = Number(match[2]);
  if (!Number.isSafeInteger(port) || port <= 0) return null;
  if (isMdnsAddress(ip)) return null;
  return { ip, port, type: match[3].toLowerCase() };
}

function selectDefaultCandidate(lines: ReadonlyArray<string>): ParsedCandidate | null {
  const candidates: Array<ParsedCandidate> = [];
  for (const line of lines) {
    if (!line.startsWith("a=candidate:")) continue;
    const parsed = parseCandidateLine(line);
    if (parsed !== null) candidates.push(parsed);
  }
  if (candidates.length === 0) return null;
  const rank = (type: string): number => {
    if (type === "relay") return 0;
    if (type === "srflx") return 1;
    if (type === "host") return 2;
    return 3;
  };
  candidates.sort((a, b) => rank(a.type) - rank(b.type));
  return candidates[0] ?? null;
}

function rewriteCandidateToMsSdp(line: string): string {
  const cleaned = line
    .replace(/\s+generation\s+\S+/g, "")
    .replace(/\s+network-id\s+\S+/g, "")
    .replace(/\s+network-cost\s+\S+/g, "");
  const tcpMatch = /\s+tcptype\s+(active|passive|so)\b/i.exec(cleaned);
  if (!tcpMatch?.[1]) return cleaned;
  const msTransport = TCP_JSEP_TO_MS[tcpMatch[1].toLowerCase()];
  if (!msTransport) return cleaned;
  return cleaned
    .replace(/\s+tcptype\s+(?:active|passive|so)\b/i, "")
    .replace(/^a=candidate:(\S+\s+\d+\s+)tcp(\s+)/i, `a=candidate:$1${msTransport}$2`);
}

function rewriteCandidateFromMsSdp(line: string): string {
  const match = /^a=candidate:(\S+\s+\d+\s+)(tcp-act|tcp-pass|tcp-so)(\s+.*)$/i.exec(line);
  if (!match?.[1] || !match[2] || !match[3]) return line;
  const jsepType = TCP_MS_TO_JSEP[match[2].toLowerCase()];
  if (!jsepType) return line;
  return `a=candidate:${match[1]}tcp${match[3]} tcptype ${jsepType}`;
}

function setMediaPortAndProtocol(
  section: SdpSection,
  port: number,
  protocol: string,
  ip: string | null,
): void {
  const header = section.lines[0];
  if (!header || !header.startsWith("m=")) return;
  const parts = header.split(" ");
  if (parts.length >= 3) {
    parts[1] = String(port);
    parts[2] = protocol;
    section.lines[0] = parts.join(" ");
  }
  if (ip !== null) {
    const addrType = ip.includes(":") ? "IP6" : "IP4";
    const cLine = `c=IN ${addrType} ${ip}`;
    const cIdx = section.lines.findIndex((line) => line.startsWith("c="));
    if (cIdx >= 0) {
      section.lines[cIdx] = cLine;
    } else {
      section.lines.splice(1, 0, cLine);
    }
  }
}

function deactivateMediaSection(section: SdpSection, label: string | null): void {
  const header = section.lines[0];
  if (!header || !header.startsWith("m=")) return;
  const mid = extractMid(section.lines);
  const kind = section.kind;
  const kept: Array<string> = [`m=${kind} 0 RTP/SAVP 34`];
  if (mid !== null) kept.push(`a=mid:${mid}`);
  if (label !== null) kept.push(`a=label:${label}`);
  kept.push("a=inactive");
  section.lines.length = 0;
  section.lines.push(...kept);
}

function removeRejectedMidsFromBundle(
  sessionSection: SdpSection,
  rejectedMids: ReadonlySet<string>,
): void {
  if (rejectedMids.size === 0) return;
  for (let i = 0; i < sessionSection.lines.length; i += 1) {
    const line = sessionSection.lines[i];
    if (!line || !line.startsWith("a=group:BUNDLE ")) continue;
    const remaining = line
      .slice("a=group:BUNDLE ".length)
      .split(/\s+/)
      .filter((mid) => mid.length > 0 && !rejectedMids.has(mid));
    if (remaining.length > 0) {
      sessionSection.lines[i] = `a=group:BUNDLE ${remaining.join(" ")}`;
    } else {
      sessionSection.lines.splice(i, 1);
      i -= 1;
    }
  }
}

/** Adapts standard Chromium WebRTC SDP into Microsoft Teams application/sdp-ngc-1.0 format. */
export function toNgcSdp(options: ToNgcSdpOptions): string {
  const audioOnly = options.audioOnly ?? false;
  const sections = splitSections(options.sdp);
  const sessionSection = sections[0];
  const rejectedMids = new Set<string>();

  let sessionFingerprint: string | null = null;
  if (sessionSection) {
    const fpIdx = sessionSection.lines.findIndex((line) => line.startsWith("a=fingerprint:"));
    if (fpIdx >= 0) {
      sessionFingerprint = sessionSection.lines[fpIdx] ?? null;
      sessionSection.lines.splice(fpIdx, 1);
    }
    if (!sessionSection.lines.some((line) => line.startsWith("a=msid-semantic:"))) {
      sessionSection.lines.push("a=msid-semantic: WMS *");
    }
  }

  let sharedCandidate: ParsedCandidate | null = null;
  for (const section of sections) {
    if (section.kind === "session") continue;
    const candidate = selectDefaultCandidate(section.lines);
    if (candidate !== null) {
      sharedCandidate = candidate;
      break;
    }
  }

  let videoIndex = 0;
  for (const section of sections) {
    if (section.kind === "session") continue;
    if (section.kind === "application") continue;

    let label = extractLabel(section.lines);
    if (label === null) {
      if (section.kind === "audio") {
        label = "main-audio";
      } else if (section.kind === "video") {
        label = videoIndex === 0 ? "main-video" : "applicationsharing-video";
      }
    }

    if (section.kind === "audio") {
      reorderAudioPayloads(section);
      ensureOpusCapabilities(section);
    }

    if (section.kind === "video") {
      if (audioOnly) {
        const mid = extractMid(section.lines);
        if (mid !== null) rejectedMids.add(mid);
        deactivateMediaSection(section, label);
        videoIndex += 1;
        continue;
      }
      reorderVideoPayloads(section);
      ensureH264Capabilities(section);
      videoIndex += 1;
    }

    const candidate = selectDefaultCandidate(section.lines) ?? sharedCandidate;
    const headerParts = (section.lines[0] ?? "").split(" ");
    const currentPort = Number(headerParts[1] ?? "0");
    if (currentPort === 0) {
      const mid = extractMid(section.lines);
      if (mid !== null) rejectedMids.add(mid);
      deactivateMediaSection(section, label);
      continue;
    }

    const targetPort = candidate?.port ?? currentPort;
    const targetIp = candidate?.ip ?? null;
    setMediaPortAndProtocol(section, targetPort, "RTP/SAVP", targetIp);

    const filteredLines: Array<string> = [section.lines[0] ?? ""];
    for (let i = 1; i < section.lines.length; i += 1) {
      const line = section.lines[i] ?? "";
      if (line.startsWith("a=candidate:")) {
        if (isMdnsCandidate(line)) continue;
        filteredLines.push(rewriteCandidateToMsSdp(line));
      } else if (line.startsWith("a=rtcp:")) {
        filteredLines.push(`a=rtcp:${targetPort}`);
      } else {
        filteredLines.push(line);
      }
    }
    section.lines.length = 0;
    section.lines.push(...filteredLines);

    if (
      sessionFingerprint !== null &&
      !section.lines.some((line) => line.startsWith("a=fingerprint:"))
    ) {
      section.lines.push(sessionFingerprint);
    }

    if (label !== null && !section.lines.some((line) => line.startsWith("a=label:"))) {
      section.lines.push(`a=label:${label}`);
    }

    if (!section.lines.some((line) => line.startsWith("a=x-signaling-fb:"))) {
      if (section.kind === "audio") {
        section.lines.push("a=x-signaling-fb:* x-message app recv:dsh");
      } else if (section.kind === "video") {
        section.lines.push("a=x-signaling-fb:* x-message app send:src recv:src,vc");
      }
    }

    if (!section.lines.some((line) => line.startsWith("a=x-ssrc-range:"))) {
      const ssrc = extractPrimarySsrc(section.lines);
      if (ssrc !== null) {
        const span = section.kind === "video" ? 99 : 0;
        section.lines.push(`a=x-ssrc-range:${ssrc}-${ssrc + span}`);
      }
    }
  }

  if (sessionSection) {
    removeRejectedMidsFromBundle(sessionSection, rejectedMids);
  }

  return joinSections(sections);
}

/** Translates incoming Teams application/sdp-ngc-1.0 into browser-safe SDP. */
export function fromNgcSdp(ngcSdp: string, offerSdp?: string): string {
  const sections = splitSections(ngcSdp);
  const rejectedMids = new Set<string>();
  const offerMediaSections =
    offerSdp !== undefined
      ? splitSections(offerSdp).filter((section) => section.kind !== "session")
      : [];
  const offerMids = offerMediaSections.map((section) => extractMid(section.lines));
  const offerExtmapsList = offerMediaSections.map((section) => extractOfferExtmaps(section.lines));

  const sessionSection = sections[0];
  if (sessionSection && sessionSection.kind === "session") {
    const cleanedSession = sessionSection.lines.filter((line) => !line.startsWith("a=x-"));
    sessionSection.lines.length = 0;
    sessionSection.lines.push(...cleanedSession);
  }

  let mediaIndex = 0;
  for (const section of sections) {
    if (section.kind === "session") continue;

    const offerExtmaps =
      offerSdp !== undefined && mediaIndex < offerExtmapsList.length
        ? (offerExtmapsList[mediaIndex] ?? null)
        : null;
    const emittedExtmapIds = new Set<string>();
    let mid: string | null = null;
    let label: string | null = null;
    let ssrcMin: number | null = null;
    let hasFingerprint = false;
    let hasSsrc = false;
    let hasDirection = false;

    const cleaned: Array<string> = [];
    for (const line of section.lines) {
      if (line.startsWith("a=fingerprint:")) {
        hasFingerprint = true;
        cleaned.push(line);
        continue;
      }
      if (line.startsWith("a=ssrc:")) {
        hasSsrc = true;
        cleaned.push(line);
        continue;
      }
      if (
        line === "a=sendrecv" ||
        line === "a=sendonly" ||
        line === "a=recvonly" ||
        line === "a=inactive"
      ) {
        hasDirection = true;
        cleaned.push(line);
        continue;
      }
      if (line.startsWith("a=mid:")) {
        mid = line.slice(6).trim();
        cleaned.push(line);
        continue;
      }
      if (line.startsWith("a=label:")) {
        label = line.slice(8).trim();
        cleaned.push(line);
        continue;
      }
      if (line.startsWith("a=extmap:")) {
        const normalized = rewriteAnswerExtmap(line, offerExtmaps);
        if (normalized !== null) {
          const idMatch = /^a=extmap:(\d+)/.exec(normalized);
          const id = idMatch?.[1];
          if (id === undefined || !emittedExtmapIds.has(id)) {
            if (id !== undefined) emittedExtmapIds.add(id);
            cleaned.push(normalized);
          }
        }
        continue;
      }
      if (line.startsWith("a=candidate:")) {
        cleaned.push(rewriteCandidateFromMsSdp(line));
        continue;
      }
      if (line.startsWith("a=x-candidates-ipv6:")) {
        cleaned.push(rewriteCandidateFromMsSdp(`a=candidate:${line.slice(20)}`));
        continue;
      }
      const ssrcRangeMatch = /^a=x-ssrc-range:(\d+)-(\d+)/.exec(line);
      if (ssrcRangeMatch?.[1]) {
        ssrcMin = Number(ssrcRangeMatch[1]);
        continue;
      }
      if (line.startsWith("a=x-") || line.startsWith("a=cryptoscale:")) {
        continue;
      }
      cleaned.push(line);
    }

    if (mid === null) {
      const fallbackMid = offerMids[mediaIndex] ?? String(mediaIndex);
      mid = fallbackMid;
      cleaned.push(`a=mid:${fallbackMid}`);
    }

    const header = cleaned[0] ?? "";
    const headerParts = header.split(" ");
    const port = Number(headerParts[1] ?? "0");
    if (
      (section.kind === "audio" || section.kind === "video") &&
      (hasFingerprint || port === 0) &&
      (headerParts[2] === "RTP/SAVP" ||
        headerParts[2] === "RTP/SAVPF" ||
        headerParts[2] === "RTP/AVP")
    ) {
      headerParts[2] = "UDP/TLS/RTP/SAVPF";
      cleaned[0] = headerParts.join(" ");
    }

    if (port === 0) {
      rejectedMids.add(mid);
      if (!hasDirection) cleaned.push("a=inactive");
    } else if (!hasSsrc && ssrcMin !== null) {
      const prefix = label ?? section.kind;
      cleaned.push(`a=ssrc:${ssrcMin} cname:teams-${prefix}`);
      cleaned.push(`a=ssrc:${ssrcMin} msid:${prefix}-${ssrcMin} ${prefix}-${ssrcMin}`);
    }

    section.lines.length = 0;
    section.lines.push(...cleaned);
    mediaIndex += 1;
  }

  if (sessionSection) {
    removeRejectedMidsFromBundle(sessionSection, rejectedMids);
  }

  return joinSections(sections);
}
