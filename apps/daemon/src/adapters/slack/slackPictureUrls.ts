/** Where the pictures are of everyone whose name was looked up, empty for someone without one. */
export const slackPictureUrls = new Map<string, string>();

/** Remembers where someone's picture is, to read it without asking who they are. */
export function noteSlackPictureUrl(teamId: string, userId: string, url: string): void {
  slackPictureUrls.set(`${teamId}:${userId}`, url);
}

/** Hands out once where someone's picture was when their name was looked up. It can change later. */
export function takeSlackPictureUrl(teamId: string, userId: string): string | undefined {
  const key = `${teamId}:${userId}`;
  const url = slackPictureUrls.get(key);
  slackPictureUrls.delete(key);
  return url;
}
