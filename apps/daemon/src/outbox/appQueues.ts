/** How one app wants to be sent to. */
interface AppQueue {
  /** The least time between two messages of one account. */
  readonly gapMs: number;
}

const WITHOUT_GAP: AppQueue = { gapMs: 0 };

/** The queues by app, which is what an account id starts with. An app that is not here has no gap. */
const APP_QUEUES: Readonly<Record<string, AppQueue>> = {
  slack: { gapMs: 1000 },
  teams: { gapMs: 300 },
};

/** Finds the queue that what an account sends goes out in. */
export function findAppQueue(accountId: string): AppQueue {
  const [app = ""] = accountId.split(":", 1);
  return APP_QUEUES[app] ?? WITHOUT_GAP;
}
