const MEET_NOTICE_RE = /-::~:~::~[\s\S]*?::~:~::-\s*/g;

/** Leaves out the notice with call details that Google Meet adds to the notes of an event. */
export function dropMeetNotice(text: string): string {
  return text.replace(MEET_NOTICE_RE, "");
}
