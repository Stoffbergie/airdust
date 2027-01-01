import { readProgram } from "../../../mac/macApp.ts";

const MEASURE_TIMEOUT_MS = 5000;
const MEGABYTES = { KB: 1 / 1024, MB: 1, GB: 1024 };

/** The memory from which the mail lists of a quiet Mail are closed again. */
export const LARGE_MAIL_MB = 260;
/** The memory from which only a restart gives a quiet Mail its small size back. */
export const HUGE_MAIL_MB = 380;

/** Measures the memory Mail takes, in megabytes. An unknown size counts as none. */
export async function measureMail(pid: number): Promise<number> {
  const text = await readProgram("/usr/bin/footprint", ["-p", String(pid)], MEASURE_TIMEOUT_MS);
  const size = /Footprint:\s*(\d+(?:\.\d+)?)\s*(KB|MB|GB)\b/.exec(text ?? "");
  if (size === null) return 0;
  return Number(size[1]) * MEGABYTES[size[2] as keyof typeof MEGABYTES];
}
