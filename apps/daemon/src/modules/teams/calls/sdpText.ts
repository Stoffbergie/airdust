/** A description of a connection: what holds for all of it, and then one part a line of media. */
export interface SdpText {
  readonly session: ReadonlyArray<string>;
  readonly media: ReadonlyArray<ReadonlyArray<string>>;
}

export function readSdp(sdp: string): SdpText {
  const session: Array<string> = [];
  const media: Array<Array<string>> = [];
  for (const line of sdp.split(/\r?\n/).filter((text) => text.length > 0)) {
    if (line.startsWith("m=")) media.push([line]);
    else (media.at(-1) ?? session).push(line);
  }
  return { session, media };
}

export function writeSdp({ session, media }: SdpText): string {
  return `${[...session, ...media.flat()].join("\r\n")}\r\n`;
}

/** The rest of the first line that starts with `prefix`. */
export function readValue(lines: ReadonlyArray<string>, prefix: string): string | undefined {
  return lines
    .find((line) => line.startsWith(prefix))
    ?.slice(prefix.length)
    .trim();
}

export function readMid(lines: ReadonlyArray<string>): string {
  return readValue(lines, "a=mid:") ?? "";
}

/** A line with port zero was turned down, and carries nothing. */
export function isRejected(lines: ReadonlyArray<string>): boolean {
  return /^m=\S+ 0 /.test(lines[0] ?? "");
}

const DIRECTION_RE = /^a=(sendrecv|sendonly|recvonly|inactive)$/;

/** Without a word about it, a line goes both ways. */
export function readDirection(lines: ReadonlyArray<string>): string {
  const found = lines.map((line) => DIRECTION_RE.exec(line)?.[1]);
  return found.find((direction) => direction !== undefined) ?? "sendrecv";
}

export function setDirection(lines: ReadonlyArray<string>, direction: string): Array<string> {
  return [...lines.filter((line) => !DIRECTION_RE.test(line)), `a=${direction}`];
}

/** Names the lines that share one connection, which are all that were not turned down. */
export function writeBundle(media: SdpText["media"]): string {
  const mids = media.filter((lines) => !isRejected(lines)).map(readMid);
  return `a=group:BUNDLE ${mids.join(" ")}`;
}
