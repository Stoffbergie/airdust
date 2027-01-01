import type { ScopedDb } from "../../scoped/ScopedDb.ts";
// @effect-diagnostics globalDate:off
import { formatLocalIso } from "../../scoped/ScopedItem.ts";
import { ArgumentError, readText } from "../callArguments.ts";
import { describeCatchUp } from "../describeUse.ts";
import type { Operation } from "../ScopeGuard.ts";
import { writeWithOwnWords } from "../tone/readTone.ts";
import { isSamePlace } from "../tone/writingPlaces.ts";
import { writeAccounts } from "./accountLines.ts";
import { answerQuestion } from "./answerQuestion.ts";
import type { Reader, ShownPlace } from "./entryLines.ts";
import { readNextPart, writeNeedsMeNow } from "./needsMeNow.ts";
import { joinParts, writeNow } from "./plainLines.ts";
import { asksForNews, readQuestion } from "./question.ts";

const MOST_QUESTIONS = 5;

async function answerOne(text: string, nowMs: number, reader: Reader): Promise<string> {
  if (/^accounts$/i.test(text)) {
    return writeAccounts(reader.scoped, { withReadTimes: true });
  }
  if (asksForNews(text)) return (await writeNeedsMeNow(reader.scoped, undefined)).text;
  return answerQuestion(text, { question: readQuestion(text, nowMs), nowMs }, reader);
}

/** Says what is wrong with one of several questions in its place, so that the others are answered. */
async function answerAmongOthers(text: string, nowMs: number, reader: Reader): Promise<string> {
  try {
    return await answerOne(text, nowMs, reader);
  } catch (error) {
    if (error instanceof ArgumentError) return error.message;
    throw error;
  }
}

/** Gives the person's own words to somebody who is the only one that searches or questions found. */
async function writeOwnWordsToOnly(
  placesShown: ReadonlyArray<ShownPlace>,
  reader: Reader,
): Promise<string> {
  const places = placesShown.map(({ place }) => place);
  const [only, ...others] = places;
  if (only === undefined || !others.every((place) => isSamePlace(place, only))) return "";
  const shownIds = placesShown.flatMap((shown) => shown.shownIds);
  const ownReader = { ...reader, isAboutOne: true, isSearch: true };
  return (await writeWithOwnWords(only, () => ({ shownIds }), ownReader)).ownWords;
}

/** Answers questions about anything, each on its own line, or says what needs the person now. */
export const look: Operation = async (scoped, params) => {
  const lines = readText(params, "q").split("\n");
  const questions = lines.map((line) => line.trim()).filter((line) => line !== "");
  if (questions.length > MOST_QUESTIONS) {
    throw new ArgumentError(`Ask ${String(MOST_QUESTIONS)} questions at most in one call`);
  }
  const isRest = (question: string) => readNextPart(question) !== undefined;
  if (questions.length > 1 && questions.some(isRest)) {
    throw new ArgumentError("Ask for the rest of a list on its own, not with other questions");
  }
  const [first = ""] = questions;
  const next = readNextPart(first);
  const isAboutAll = first === "" || (questions.length === 1 && asksForNews(first));
  if (isAboutAll || next !== undefined) {
    const { text, amount } = await writeNeedsMeNow(scoped, next);
    return { ok: true, data: text, use: describeCatchUp(amount) };
  }
  const nowMs = Date.now();
  const placesShown: Array<ShownPlace> = [];
  const isAboutOne = questions.length === 1;
  const reader = { scoped, now: formatLocalIso(nowMs), isAboutOne, placesShown };
  const answers: Array<string> = [];
  if (isAboutOne) answers.push(await answerOne(first, nowMs, reader));
  for (const text of isAboutOne ? [] : questions) {
    answers.push(`> ${text}\n${await answerAmongOthers(text, nowMs, reader)}`);
  }
  const ownWords = await writeOwnWordsToOnly(placesShown, reader);
  return { ok: true, data: joinParts([writeNow(nowMs), ...answers, ownWords], "\n\n") };
};

/** Says what a connection may do as a chat starts. That is no use of it, and nothing is read. */
export function writeRights(scoped: ScopedDb): string {
  const rights = writeAccounts(scoped, { withReadTimes: false });
  return `As this chat starts (look accounts has it as it is later):\n${rights}`;
}
