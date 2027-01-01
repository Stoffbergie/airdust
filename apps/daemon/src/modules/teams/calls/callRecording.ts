import { asRecord, asString } from "../../../formats/jsonValue.ts";

/** Whether a call is recorded, and which report of Teams said so. */
export interface CallRecording {
  readonly isOn: boolean;
  readonly sequence: number;
}

/** Reads whether the call is recorded. News about something else, or older news, changes nothing. */
export function updateCallRecording(
  known: CallRecording,
  news: Record<string, unknown>,
): CallRecording {
  const report = asRecord(asRecord(news["meetingStates"])["cloudRecording"]);
  const state = asString(asRecord(report["value"])["State"]);
  const sequence = Number(report["sequenceNumber"] ?? 0);
  if (state === "" || sequence < known.sequence) return known;
  return { isOn: state === "Active", sequence };
}
