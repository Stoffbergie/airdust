const MEET_NOTICE_LINE_RE = /-::~:~::~[:~]*::~:~::-\s*/g;

/** Leaves out the lines that Google Meet puts around the call details in the notes of an event. */
export function dropMeetNotice(text: string): string {
  return text.replace(MEET_NOTICE_LINE_RE, "");
}
