// @effect-diagnostics cryptoRandomUUID:off
import type { FeedbackPicture } from "@airdust/contracts";

import { isDialogOpen } from "../../ui/behaviour/overlayScrim.ts";
import {
  holdSteps,
  listReports,
  markReportSeen,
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
  type FeedbackDraft,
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

/** Counts up when the panel opens, closes or sends, so that a late answer knows it is late. */
let session = 0;

function startSession(): number {
  session += 1;
  return session;
}

/** The report as Airdust began it, which nobody wrote or changed yet. */
let startedDraft: FeedbackDraft = EMPTY_DRAFT;

/** What a report starts with that opens once its picture is taken. */
let textToStart = "";

/** Whether someone wrote or added something, beside what Airdust put there. */
function hasWork(): boolean {
  const { draft, picturesToCome } = readFeedback();
  const startedPictures = new Set(startedDraft.pictures);
  const hasOwnPicture = draft.pictures.some((picture) => !startedPictures.has(picture));
  const isAsStarted = draft.text === startedDraft.text && draft.kind === startedDraft.kind;
  const hasWritten = draft.text.trim() !== "" && !isAsStarted;
  return hasWritten || hasOwnPicture || picturesToCome > 0;
}

/** Reads the reports of before, which also asks how they stand when that was a while ago. */
export async function refreshReports(isLooking: boolean): Promise<void> {
  const reports = await listReports(isLooking).catch(() => undefined);
  if (reports === undefined) return;
  const { page, shownId, isBusy } = readFeedback();
  const shown = reports.find(({ id }) => id === shownId);
  if (page === "waiting" && shown === undefined && !isBusy) closeFeedback();
  const hasSentShown = page === "waiting" && shown !== undefined && shown.state !== "waiting";
  changeFeedback({ reports, ...(hasSentShown && { page: "sent" }) });
}

function showNews(id: string): void {
  const reports = readFeedback().reports.map((report) =>
    report.id === id ? { ...report, isNews: false } : report,
  );
  changeFeedback({ page: "news", shownId: id, reports, problem: null });
  void markReportSeen(id).catch(() => undefined);
}

async function takePictureWithoutPanel(wasShown: boolean): Promise<string | undefined> {
  if (wasShown) {
    await new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    });
  }
  return takeWindowPicture();
}

/**
 * Opens the panel to write, after a picture was taken of the window without it. Starts with `text`,
 * unless someone is writing already.
 */
export async function writeFeedback(text = ""): Promise<void> {
  if (readFeedback().isOpening) {
    if (text !== "") textToStart = text;
    return;
  }
  startSession();
  holdSteps();
  changeFeedback({ isOverDialog: isDialogOpen() });
  if (hasWork()) {
    changeFeedback({ page: "write", problem: null });
    return;
  }
  textToStart = text;
  const wasShown = readFeedback().page !== null;
  changeFeedback({ isOpening: true, page: null, trace: null });
  const patience = new Promise<undefined>((resolve) => {
    window.setTimeout(() => resolve(undefined), PICTURE_PATIENCE_MS);
  });
  const dataUrl = await Promise.race([takePictureWithoutPanel(wasShown), patience]);
  if (hasWork()) {
    changeFeedback({ isOpening: false, page: "write" });
    return;
  }
  const pictures = dataUrl === undefined ? [] : [createPicture({ origin: "window", dataUrl })];
  startedDraft = { ...EMPTY_DRAFT, text: textToStart, pictures };
  changeFeedback({ isOpening: false, page: "write", problem: null, draft: startedDraft });
  void refreshReports(true);
}

/** Opens the panel with news about a report, or else to write. */
export function openFeedback(): void {
  const news = readFeedback().reports.find(({ isNews }) => isNews);
  if (news === undefined) void writeFeedback();
  else showNews(news.id);
}

export function closeFeedback(): void {
  startSession();
  const isUnwritten = !hasWork();
  if (isUnwritten) releaseSteps();
  changeFeedback({
    page: null,
    isOverDialog: false,
    trace: null,
    ...(isUnwritten && { draft: EMPTY_DRAFT }),
  });
}

export async function addPictures(files: ReadonlyArray<File>): Promise<void> {
  const { draft, picturesToCome } = readFeedback();
  const room = MAX_PICTURES - draft.pictures.length - picturesToCome;
  const pictures = files.filter((file) => file.type.startsWith("image/"));
  if (pictures.length === 0) {
    changeFeedback({ problem: "Only pictures can go with a report" });
    return;
  }
  const taken = pictures.slice(0, Math.max(0, room));
  const isFull = pictures.length > taken.length;
  changeFeedback({
    picturesToCome: picturesToCome + taken.length,
    problem: isFull ? "Four pictures go with a report at most" : null,
  });
  const read = await Promise.allSettled(taken.map(readPicture));
  const added = read.flatMap((result) =>
    result.status === "fulfilled" ? createPicture({ origin: "added", dataUrl: result.value }) : [],
  );
  changeDraft({ pictures: [...readFeedback().draft.pictures, ...added] });
  changeFeedback({ picturesToCome: readFeedback().picturesToCome - taken.length });
  if (added.length < taken.length) changeFeedback({ problem: "That picture could not be read" });
  if (readFeedback().page === null && !hasWork()) releaseSteps();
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
  const own = session;
  return runInPanel(async () => {
    const trace = readFeedback().draft.trace ?? (await prepareTrace());
    if (session === own) changeFeedback({ trace, page: "trace" });
  });
}

/** Shows at once that something is on its way. Says later whether that is still what is shown. */
function showSending(): () => boolean {
  const own = startSession();
  changeFeedback({ page: "sending", trace: null, problem: null });
  return () => session === own;
}

/** Sends the report. From the page that shows what is sent, exactly that goes out. */
export async function sendFeedback(): Promise<void> {
  const { draft, trace: seenTrace, picturesToCome } = readFeedback();
  if (picturesToCome > 0) return;
  startedDraft = EMPTY_DRAFT;
  const isStillShown = showSending();
  changeFeedback({ draft: EMPTY_DRAFT });
  let trace = seenTrace ?? draft.trace;
  try {
    trace ??= await prepareTrace();
    const kept = await sendReport({
      kind: draft.kind,
      text: draft.text.trim(),
      pictures: draft.pictures.map(({ origin, dataUrl }) => ({ origin, dataUrl })),
      trace,
    });
    const others = readFeedback().reports.filter(({ id }) => id !== kept.id);
    changeFeedback({ reports: [kept, ...others] });
    const page = kept.state === "waiting" ? "waiting" : "sent";
    if (isStillShown()) changeFeedback({ page, shownId: kept.id });
  } catch (error) {
    if (!hasWork()) changeFeedback({ draft: { ...draft, trace } });
    changeFeedback({ problem: `Your report was not sent. ${describeProblem(error)}` });
    if (isStillShown()) changeFeedback({ page: "write" });
  }
  await refreshReports(true);
}

export function showWaiting(id: string): void {
  startSession();
  changeFeedback({ page: "waiting", shownId: id, problem: null });
}

/** Takes back a report that waits, to go on writing it. A newer draft is never lost for it. */
export function takeBackFeedback(id: string): Promise<void> {
  const own = session;
  return runInPanel(async () => {
    if (hasWork()) throw new Error("Send or clear what you are writing first");
    const report = await takeReportBack(id);
    if (hasWork()) {
      await sendReport(report);
    } else {
      startedDraft = EMPTY_DRAFT;
      const pictures = report.pictures.map(createPicture);
      changeFeedback({ draft: { ...report, pictures } });
      if (session === own) changeFeedback({ page: "write" });
    }
    await refreshReports(true);
  });
}

export async function reportStillHappens(id: string): Promise<void> {
  const isStillShown = showSending();
  try {
    await reopenReport(id);
    if (isStillShown()) changeFeedback({ page: "sent" });
  } catch (error) {
    if (isStillShown()) changeFeedback({ page: "news", problem: describeProblem(error) });
  }
  await refreshReports(true);
}
