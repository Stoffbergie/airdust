export interface NgcRemoteSource {
  readonly mid: string | null;
  readonly mediaKind: string;
  readonly label: string | null;
  readonly sourceStreamId: string | null;
  readonly ssrcMin: number | null;
  readonly ssrcMax: number | null;
  readonly maxBitrateKbps: number | null;
}

export interface ParsedNgcSdp {
  readonly browserSdp: string;
  readonly remoteSources: ReadonlyArray<NgcRemoteSource>;
}

export interface ToNgcSdpOptions {
  readonly sdp: string;
  readonly audioOnly?: boolean;
}

interface SdpSection {
  readonly kind: "session" | string;
  readonly lines: Array<string>;
}

const HARDWARE_VIDEO_PRIORITY = ["H264", "H265", "HEVC", "AV1", "VP9", "VP8"];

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

function deactivateMediaSection(section: SdpSection): void {
  const header = section.lines[0];
  if (!header || !header.startsWith("m=")) return;
  const parts = header.split(" ");
  if (parts.length >= 2) {
    parts[1] = "0";
    section.lines[0] = parts.join(" ");
  }
  for (let i = 1; i < section.lines.length; i += 1) {
    const line = section.lines[i];
    if (line === "a=sendrecv" || line === "a=sendonly" || line === "a=recvonly") {
      section.lines[i] = "a=inactive";
    }
  }
}

function extractMid(lines: ReadonlyArray<string>): string | null {
  for (const line of lines) {
    if (line.startsWith("a=mid:")) return line.slice(6).trim();
  }
  return null;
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

/** Adapts standard Chromium WebRTC SDP into Teams application/sdp-ngc-1.0 format. */
export function toNgcSdp(options: ToNgcSdpOptions): string {
  const audioOnly = options.audioOnly ?? false;
  const sections = splitSections(options.sdp);
  const rejectedMids = new Set<string>();

  let videoIndex = 0;
  for (const section of sections) {
    if (section.kind === "session") continue;

    if (section.kind === "video") {
      if (audioOnly) {
        deactivateMediaSection(section);
        const mid = extractMid(section.lines);
        if (mid !== null) rejectedMids.add(mid);
      } else {
        reorderVideoPayloads(section);
        if (!section.lines.some((line) => line.startsWith("a=label:"))) {
          const label = videoIndex === 0 ? "main-video" : "applicationsharing-video";
          section.lines.push(`a=label:${label}`);
        }
      }
      videoIndex += 1;
    }

    if (
      (section.kind === "audio" || (section.kind === "video" && !audioOnly)) &&
      !section.lines.some((line) => line.startsWith("a=x-ssrc-range:"))
    ) {
      const ssrc = extractPrimarySsrc(section.lines);
      if (ssrc !== null) {
        section.lines.push(`a=x-ssrc-range:${ssrc}-${ssrc + 99}`);
      }
    }
  }

  const sessionSection = sections[0];
  if (sessionSection) {
    removeRejectedMidsFromBundle(sessionSection, rejectedMids);
  }

  return joinSections(sections);
}

/** Translates incoming Teams application/sdp-ngc-1.0 into browser-safe SDP plus NGC metadata. */
export function fromNgcSdp(ngcSdp: string): ParsedNgcSdp {
  const sections = splitSections(ngcSdp);
  const remoteSources: Array<NgcRemoteSource> = [];

  for (const section of sections) {
    if (section.kind === "session") continue;

    let mid: string | null = null;
    let label: string | null = null;
    let sourceStreamId: string | null = null;
    let ssrcMin: number | null = null;
    let ssrcMax: number | null = null;
    let maxBitrateKbps: number | null = null;

    const cleaned: Array<string> = [];
    for (const line of section.lines) {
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
      if (line.startsWith("a=x-source-streamid:")) {
        sourceStreamId = line.slice(20).trim();
        continue;
      }
      const ssrcRangeMatch = /^a=x-ssrc-range:(\d+)-(\d+)/.exec(line);
      if (ssrcRangeMatch?.[1] && ssrcRangeMatch[2]) {
        ssrcMin = Number(ssrcRangeMatch[1]);
        ssrcMax = Number(ssrcRangeMatch[2]);
        continue;
      }
      if (
        line.startsWith("a=x-caps:") ||
        line.startsWith("a=x-source:") ||
        line.startsWith("a=x-mediasettings:") ||
        line.startsWith("a=x-signaling-fb:") ||
        line.startsWith("a=x-multi-stream:") ||
        line.startsWith("a=x-data-protocol:")
      ) {
        continue;
      }
      const maxBrMatch = /max-br=(\d+)/.exec(line);
      if (maxBrMatch?.[1]) {
        maxBitrateKbps = Number(maxBrMatch[1]);
      }
      cleaned.push(line);
    }

    section.lines.length = 0;
    section.lines.push(...cleaned);

    remoteSources.push({
      mid,
      mediaKind: section.kind,
      label,
      sourceStreamId,
      ssrcMin,
      ssrcMax,
      maxBitrateKbps,
    });
  }

  return {
    browserSdp: joinSections(sections),
    remoteSources,
  };
}
