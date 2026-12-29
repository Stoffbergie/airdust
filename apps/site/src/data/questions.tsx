import type { ReactNode } from "react";

import { REPO_URL } from "./links.ts";

export interface Question {
  readonly question: string;
  readonly answer: ReactNode;
  /** Lets other parts of the page, and old links, open this answer. */
  readonly anchor?: string;
}

const SETUP_STEPS = [
  "Drag Airdust to your Applications and open it.",
  "Turn on Full Disk Access when it asks, and let Airdust reopen.",
  "Pick the accounts you want to see, and allow your calendar.",
  "If your Mac asks about the Keychain for Teams or Slack, choose Always Allow. That lets Airdust use the sign-in you already have, without asking each time.",
  "Turn on sending when you’re ready. WhatsApp needs one small shortcut for that.",
];

export const FIRST_QUESTIONS: ReadonlyArray<Question> = [
  {
    question: "Will it work with my apps?",
    answer: (
      <p>
        For mail, Airdust shows every account in Apple’s Mail app. If you read Gmail in a browser,
        or use the Outlook app, add that account to Apple Mail first. Your calendar works the same
        way: if it’s in Apple’s Calendar app, it’s in Airdust. For Teams, Slack and WhatsApp, have
        the Mac app installed and signed in. The versions in your browser don’t count.
      </p>
    ),
  },
  {
    question: "Won’t that be one very full inbox?",
    answer: (
      <p>
        Less than you’d think. Messages from one person come in. Groups and channels wait until
        someone mentions you, and you can change that for each one. Mail comes in as usual. Settle
        what’s done, and the list gets short.
      </p>
    ),
  },
  {
    question: "Do I still need my other apps?",
    answer: (
      <p>
        Yes, keep them installed and signed in. You just don’t have to look at them. Leave WhatsApp
        running, so new messages come in. Airdust may start Teams or WhatsApp in the background, out
        of sight. What you send from Airdust shows up there too, and the other way around.
      </p>
    ),
  },
  {
    question: "Will I get every notification twice?",
    answer: (
      <p>
        Only if you want them twice. Airdust’s notifications are off until you turn them on. When
        you do, switch off the ones in your other apps. You can answer or settle right from the
        notification.
      </p>
    ),
  },
  {
    question: "How do I set it up?",
    answer: (
      <>
        <p>There is no Airdust account to make.</p>
        <ol>
          {SETUP_STEPS.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </>
    ),
  },
  {
    question: "Why does it need all that access?",
    anchor: "access",
    answer: (
      <p>
        Mail, WhatsApp and Notes keep their things in a place macOS locks. Full Disk Access opens
        it. It is a broad switch, and macOS has no smaller one for just those apps. Airdust uses it
        for the apps you connect. The Keychain is where Teams and Slack keep the sign-in you already
        have. You can take any of it back in System Settings, and the code is open if you want to
        check.
      </p>
    ),
  },
  {
    question: "Where do my messages go?",
    anchor: "privacy",
    answer: (
      <p>
        Airdust keeps its copy on your Mac. To stay up to date and to send, it talks straight to
        services like Teams and Slack. There is no server of ours in between, so we never see a
        word. Don’t take our word for it: all of the code is <a href={REPO_URL}>open on GitHub</a>.
      </p>
    ),
  },
  {
    question: "Can I use it with my work accounts?",
    answer: (
      <p>
        It uses the sign-in you already have on your Mac. Some companies limit which apps you may
        use, and Airdust doesn’t change that. If you’re not sure, ask them first.
      </p>
    ),
  },
];

export const MORE_QUESTIONS: ReadonlyArray<Question> = [
  {
    question: "Is it made by Microsoft, Slack or WhatsApp?",
    answer: (
      <p>
        No. Airdust is independent, and none of them made it or checked it. It works with the apps
        you already have.
      </p>
    ),
  },
  {
    question: "What about apps you don’t list?",
    answer: (
      <p>
        They stay where they are. Today Airdust gathers Mail, Teams, Slack, WhatsApp, Calendar,
        Notes and Reminders, and nothing else.
      </p>
    ),
  },
  {
    question: "What happens to a message I settle?",
    answer: (
      <p>
        It leaves your list in Airdust, and that is all. Nothing is deleted, and nothing moves in
        Mail, Teams, Slack or WhatsApp. If they write again, it comes back. Search finds it either
        way.
      </p>
    ),
  },
  {
    question: "Which Macs does it run on?",
    answer: (
      <p>
        Macs with Apple silicon, so M1 or newer, on macOS 14 or later. An Intel Mac won’t open it.
      </p>
    ),
  },
  {
    question: "Is there an iPhone app?",
    answer: (
      <p>No, Airdust is only for the Mac. On your phone, your usual apps carry on as before.</p>
    ),
  },
  {
    question: "How do I remove it?",
    answer: (
      <p>
        Drag Airdust to the Trash. To remove its copy of your messages too, delete the Airdust
        folder in Library, Application Support. Nothing changes in your other apps.
      </p>
    ),
  },
  {
    question: "Can I use an assistant with it?",
    anchor: "agents",
    answer: (
      <p>
        If you want to. Connect Claude or Codex and choose which accounts it sees. What it reads
        then goes to the company behind it. Airdust has no AI of its own.
      </p>
    ),
  },
];
