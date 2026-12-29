import { startCalendar } from "./calendar.ts";
import { startCall } from "./call.ts";
import { startChats } from "./chats.ts";
import { startDownloads } from "./downloads.ts";
import { startEarth, startHorizon, startOrbit, startPile } from "./globes.ts";
import { startHeader } from "./header.ts";
import { all, whenSeen } from "./page.ts";
import { startQuestions } from "./questions.ts";
import { startSearch } from "./search.ts";
import { startSettleList } from "./settleList.ts";
import { startWindowChoices } from "./windowChoices.ts";
import { mailAt, startWindowMails } from "./windowMails.ts";
import { startWindowReplies } from "./windowReplies.ts";
import { endUndo, startWindowSettle } from "./windowSettle.ts";

function startDemoSwitches(): void {
  for (const flip of all(".flip")) {
    flip.addEventListener("click", () => {
      flip.setAttribute("aria-checked", String(flip.getAttribute("aria-checked") !== "true"));
    });
  }
}

/** Marks the page while someone uses the keyboard, so text boxes show their outline only then. */
function watchKeyboard(): void {
  const page = document.documentElement;
  addEventListener("keydown", (event) => {
    if (event.key === "Tab") {
      page.classList.add("keys");
    }
  });
  addEventListener("pointerdown", () => {
    page.classList.remove("keys");
  });
}

function startWindow(): void {
  startWindowMails(endUndo);
  startWindowSettle();
  startWindowChoices();
  startWindowReplies();
  whenSeen(mailAt(4), 1, () => {
    mailAt(1).classList.add("beckon");
  });
}

/** Starts the page part by part, so scrolling and tapping never wait for all of it. */
function startInTurn(parts: ReadonlyArray<() => void>): void {
  const [start, ...rest] = parts;
  if (start === undefined) {
    return;
  }
  start();
  window.setTimeout(startInTurn, 0, rest);
}

startInTurn([
  startEarth,
  startHeader,
  startDownloads,
  startWindow,
  startOrbit,
  startChats,
  () => {
    startSettleList(startPile());
  },
  startSearch,
  startCalendar,
  startCall,
  startQuestions,
  startDemoSwitches,
  watchKeyboard,
  startHorizon,
]);
