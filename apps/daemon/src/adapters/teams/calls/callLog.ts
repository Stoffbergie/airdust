// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import { asRecord } from "../../jsonValue.ts";
import { isTeamsApiError } from "../teamsHttp.ts";

const LONGEST_NOTE = 200;

/**
 * Writes down how a call goes, to look up afterwards why one failed. Only words of Airdust itself
 * and numbers belong here: no names, links, addresses or anything Teams wrote.
 */
export function logCall(text: string): void {
  process.stderr.write(`[airdustd] ${new Date().toISOString()} call: ${text}\n`);
}

/** The numbers Teams gives as the reason, which it puts at the top of a message or one step in. */
export function describeCodes(message: Record<string, unknown>): string {
  const holders = [message, ...Object.values(message).map(asRecord)];
  const holder = holders.find(({ code }) => typeof code === "number");
  if (holder === undefined) return "no code";
  const subCode = typeof holder["subCode"] === "number" ? `, ${String(holder["subCode"])}` : "";
  return `code ${String(holder["code"])}${subCode}`;
}

/** What went wrong. Text that others wrote is left out, since it can quote what it is about. */
function describeError(error: unknown): string {
  if (isTeamsApiError(error)) return error.message;
  if (!(error instanceof Error)) return "unknown";
  const code = asRecord(error.cause)["code"] ?? asRecord(error)["code"];
  if (typeof code === "string") return `${error.name} ${code}`;
  return error.constructor === Error ? error.message : error.name;
}

/** Writes down why a step of a call failed, and lets it fail. */
export async function logCallFailure<T>(step: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    logCall(`could not ${step}: ${describeError(error)}`);
    throw error;
  }
}

/** Writes down what the window saw. A description of a connection it quotes is cut off. */
export function logCallNote(note: string): void {
  const text = note
    .replace(/[a-z]=.*/s, "…")
    .replace(/\s+/g, " ")
    .trim();
  logCall(`window: ${text.slice(0, LONGEST_NOTE)}`);
}
