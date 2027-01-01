// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import { KnownFailure } from "@airdust/shared/app/knownFailure";

import { asRecord } from "../../../formats/jsonValue.ts";
import { isTeamsApiError } from "../teamsHttp.ts";

const LONGEST_NOTE = 200;

/**
 * Writes down how a call goes, to look up afterwards why one failed. Only words of Airdust itself
 * and numbers belong here: no names, links, addresses or anything Teams wrote.
 */
export function logCall(text: string): void {
  process.stderr.write(`[airdustd] ${new Date().toISOString()} call: ${text}\n`);
}

/** Finds the numbers Teams gives as the reason, wherever in its message they are. */
export function findCodes(message: unknown): Record<string, unknown> | undefined {
  if (typeof message !== "object" || message === null) return undefined;
  const record = asRecord(message);
  if (typeof record["code"] === "number") return record;
  return Object.values(message)
    .map(findCodes)
    .find((found) => found !== undefined);
}

/** The first number Teams gives as the reason, which counts as in HTTP and SIP. */
export function readCode(message: Record<string, unknown>): number | undefined {
  const code = findCodes(message)?.["code"];
  return typeof code === "number" ? code : undefined;
}

/** The numbers Teams gives as the reason. */
export function describeCodes(message: Record<string, unknown>): string {
  const holder = findCodes(message);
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
  const isOwnMessage = error.constructor === Error || error instanceof KnownFailure;
  return isOwnMessage ? error.message : error.name;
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

/** Writes down what the window saw. */
export function logCallNote(note: string): void {
  const text = note.replace(/\s+/g, " ").trim();
  logCall(`window: ${text.slice(0, LONGEST_NOTE)}`);
}
