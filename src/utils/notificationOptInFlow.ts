export type NotificationPromptResult = 'allowed' | 'declined';

/**
 * Resolves the system prompt, then runs the matching local-notification action.
 * Neither a permission failure nor a scheduling failure throws: Allow and Deny
 * both leave the opt-in screen.
 */
export async function finishNotificationPrompt(actions: {
  requestPermission: () => Promise<boolean>;
  onAllowed: () => Promise<void>;
  onDeclined: () => Promise<void>;
}): Promise<NotificationPromptResult> {
  let granted = false;
  try {
    granted = await actions.requestPermission();
  } catch {
    granted = false;
  }

  try {
    if (granted) {
      await actions.onAllowed();
    } else {
      await actions.onDeclined();
    }
  } catch {
    // Scheduling or tag updates must not keep the user on the opt-in screen.
  }

  return granted ? 'allowed' : 'declined';
}
