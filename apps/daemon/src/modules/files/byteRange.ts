/** The part of a file to send, with the status and headers that say which part it is. */
interface SentPart {
  readonly status: 200 | 206;
  readonly start: number;
  readonly end: number;
  readonly headers: Readonly<Record<string, string>>;
}

/** Reads which part a player asks for when somebody jumps ahead, or all of it when it does not. */
export function readSentPart(header: string | undefined, size: number): SentPart | "invalid" {
  const whole = {
    status: 200,
    start: 0,
    end: size - 1,
    headers: { "accept-ranges": "bytes", "content-length": String(size) },
  } as const;
  const [, from = "", to = ""] = /^bytes=(\d*)-(\d*)$/.exec(header ?? "") ?? [];
  if (from === "" && to === "") return whole;
  const start = from === "" ? Math.max(0, size - Number(to)) : Number(from);
  const end = from === "" || to === "" ? size - 1 : Math.min(Number(to), size - 1);
  if (start > end) return "invalid";
  const headers = {
    "accept-ranges": "bytes",
    "content-length": String(end - start + 1),
    "content-range": `bytes ${String(start)}-${String(end)}/${String(size)}`,
  };
  return { status: 206, start, end, headers };
}

/** Whether an answer holds the whole file, also when it was asked for as a part. */
export function isWholeFile(status: number, contentRange: string | null): boolean {
  if (status !== 206) return status === 200;
  const [, end, size] = /^bytes 0-(\d+)\/(\d+)$/.exec(contentRange ?? "") ?? [];
  return end !== undefined && Number(end) + 1 === Number(size);
}
