/** Sign-ins Microsoft withdrew before their end. They count as over. */
const withdrawnTokens = new Set<string>();

/** Notes a sign-in Microsoft wants renewed although it is not over, as after a network change. */
export function noteWithdrawnSignIn(token: string, response: Response): void {
  const reason = response.headers.get("www-authenticate") ?? "";
  if (response.status === 401 && reason.includes("insufficient_claims")) withdrawnTokens.add(token);
}

/** Whether to leave out this sign-in and wait until Teams has another one. */
export function isSignInWithdrawn(token: string): boolean {
  return withdrawnTokens.has(token);
}

export function clearWithdrawnSignIns(): void {
  withdrawnTokens.clear();
}
