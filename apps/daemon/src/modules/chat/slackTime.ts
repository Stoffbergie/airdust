/** Reads the time a Slack `ts` names, in milliseconds. */
export function slackTsToMs(ts: string): number {
  return Math.floor(Number(ts) * 1000);
}
