/** Distinct log for the code-entry screen when a config guard throws. */
export function reportUnconfiguredCodeCheck(error: unknown): void {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  if (!message.toLowerCase().includes('not configured')) {
    return;
  }
  console.error(
    '[RedeemInviteCode] Appwrite code check failed because a required ID is not configured. The screen is showing the generic error instead of this detail.',
    message
  );
}
