// @effect-diagnostics cryptoRandomUUID:off
import type { FeedbackPicture } from "@airdust/contracts";

import {
  holdSteps,
  listReports,
  markReportsSeen,
  prepareTrace,
  releaseSteps,
  reopenReport,
  sendReport,
  takeReportBack,
} from "./feedbackCalls.ts";
import {
  changeDraft,
  changeFeedback,
  type DraftPicture,
  EMPTY_DRAFT,
  readFeedback,
} from "./feedbackState.ts";
import { readPicture } from "./pictureCanvas.ts";
import { takeWindowPicture } from "./windowPicture.ts";

export const MAX_PICTURES = 4;
/** The panel opens without a picture when taking one is slow. */
const PICTURE_PATIENCE_MS = 250;

function describeProblem(error: unknown): string {
  return error instanceof Error ? error.message : "That did not work";
}

function createPicture(picture: FeedbackPicture): DraftPicture {
  return { ...picture, id: crypto.randomUUID() };
}

/** Reads the reports of before, which also asks how they stand when that was a while ago. */
export async function refreshReports(isLooking: boolean): Promise<void> {
  const reports = await listReports(isLooking).catch(() => undefined);
  if (reports === undefined) return;
  const { page } = readFeedback();
  const hasSentWaiting = page === "waiting" && !reports.some(({ state }) => state === "waiting");
  changeFeedback({ reports, ...(hasSentWaiting && { page: "sent" }) });
}

/** Opens the panel, after a picture was taken of the window without it. */
export async function openFeedback(): Promise<void> {
  if (readFeedback().isOpening) return;
  const { draft, reports } = readFeedback();
  if (reports.some(({ isNews }) => isNews)) {
    changeFeedback({ page: "news", problem: null });
    void markReportsSeen().catch(() => undefined);
    return;
  }
  holdSteps();
  if (draft.text !== "" || draft.pictures.length > 0) {
    changeFeedback({ page: "write", problem: null });
    return;
  }
  changeFeedback({ isOpening: true });
  const patience = new Promise<undefined>((resolve) => {
    window.setTimeout(() => resolve(undefined), PICTURE_PATIENCE_MS);
  });
  const dataUrl = await Promise.race([takeWindowPicture(), patience]);
  const pictures = dataUrl === undefined ? [] : [createPicture({ origin: "window", dataUrl })];
  changeFeedback({
    isOpening: false,
    page: "write",
    problem: null,
    draft: { ...EMPTY_DRAFT, pictures },
  });
  void refreshReports(true);
}

export function closeFeedback(): void {
  const { draft, reports } = readFeedback();
  const isUnwritten =
    draft.text.trim() === "" && draft.pictures.every(({ origin }) => origin === "window");
  if (isUnwritten) releaseSteps();
  changeFeedback({
    page: null,
    trace: null,
    reports: reports.map((report) => ({ ...report, isNews: false })),
    ...(isUnwritten && { draft: EMPTY_DRAFT }),
  });
}

export async function addPictures(files: ReadonlyArray<File>): Promise<void> {
  const room = MAX_PICTURES - readFeedback().draft.pictures.length;
  const pictures = files.filter((file) => file.type.startsWith("image/"));
  if (pictures.length === 0) {
    changeFeedback({ problem: "Only pictures can go with a report" });
    return;
  }
  const read = await Promise.allSettled(pictures.slice(0, room).map(readPicture));
  const added = read.flatMap((result) =>
    result.status === "fulfilled" ? createPicture({ origin: "added", dataUrl: result.value }) : [],
  );
  const hasFailed = added.length < Math.min(pictures.length, room);
  const problem = hasFailed ? "That picture could not be read" : null;
  const isFull = pictures.length > room;
  changeDraft({ pictures: [...readFeedback().draft.pictures, ...added].slice(0, MAX_PICTURES) });
  changeFeedback({ problem: isFull ? "Four pictures go with a report at most" : problem });
}

export function removePicture(id: string): void {
  const { pictures } = readFeedback().draft;
  changeDraft({ pictures: pictures.filter((picture) => picture.id !== id) });
}

export function replacePicture(id: string, dataUrl: string): void {
  const { pictures } = readFeedback().draft;
  changeDraft({
    pictures: pictures.map((picture) => (picture.id === id ? { ...picture, dataUrl } : picture)),
  });
}

/** Runs one thing at a time and says in the panel what went wrong with it. */
async function runInPanel(run: () => Promise<void>): Promise<void> {
  if (readFeedback().isBusy) return;
  changeFeedback({ isBusy: true, problem: null });
  await run().catch((error: unknown) => changeFeedback({ problem: describeProblem(error) }));
  changeFeedback({ isBusy: false });
}

export function showTrace(): Promise<void> {
  return runInPanel(async () => changeFeedback({ trace: await prepareTrace(), page: "trace" }));
}

/** Whether the panel is still waiting for an answer, and was not closed in the meantime. */
function isSendingShown(): boolean {
  return readFeedback().page === "sending";
}

/** Sends the report. From the page that shows what is sent, exactly that goes out. */
export async function sendFeedback(): Promise<void> {
  const { draft, trace } = readFeedback();
  changeFeedback({ draft: EMPTY_DRAFT, trace: null, page: "sending", problem: null });
  try {
    const kept = await sendReport({
      kind: draft.kind,
      text: draft.text.trim(),
      pictures: draft.pictures.map(({ origin, dataUrl }) => ({ origin, dataUrl })),
      trace: trace ?? (await prepareTrace()),
    });
    const others = readFeedback().reports.filter(({ id }) => id !== kept.id);
    changeFeedback({ reports: [kept, ...others] });
    if (isSendingShown()) changeFeedback({ page: kept.state === "waiting" ? "waiting" : "sent" });
  } catch (error) {
    if (readFeedback().draft.text === "") changeFeedback({ draft });
    if (isSendingShown()) changeFeedback({ page: "write", problem: describeProblem(error) });
  }
  await refreshReports(true);
}

/** Takes back the newest report that waits, to go on writing it. */
export function takeBackFeedback(): Promise<void> {
  return runInPanel(async () => {
    const waiting = readFeedback().reports.find(({ state }) => state === "waiting");
    if (waiting === undefined) return;
    const { kind, text, pictures } = await takeReportBack(waiting.id);
    holdSteps();
    changeFeedback({
      draft: { kind, text, pictures: pictures.map(createPicture) },
      page: "write",
    });
    await refreshReports(true);
  });
}

export async function reportStillHappens(id: string): Promise<void> {
  changeFeedback({ page: "sending", problem: null });
  try {
    await reopenReport(id);
    if (isSendingShown()) changeFeedback({ page: "sent" });
  } catch (error) {
    if (isSendingShown()) changeFeedback({ page: "news", problem: describeProblem(error) });
  }
  await refreshReports(true);
}
