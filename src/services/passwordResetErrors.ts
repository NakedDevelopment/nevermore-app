export const RESET_LINK_EXPIRED_MESSAGE =
  'This reset link has expired or was already used. Request a new one.';

const GENERIC_RESET_FAILURE = 'Failed to reset password. Please try again.';

const REJECTED_REASONS = new Set(['used', 'expired', 'wrong_secret', 'link_rejected']);

function readField(error: unknown, field: string): string {
  if (!error || typeof error !== 'object') return '';
  const value = (error as Record<string, unknown>)[field];
  return typeof value === 'string' ? value : '';
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return readField(error, 'message');
}

/**
 * Copy for the create-new-password screen. A used link, an expired link, a
 * wrong secret, and Appwrite's invalid-credentials text all become the same
 * sentence. Other failures keep their own message.
 */
export function mapPasswordResetScreenError(error: unknown): string {
  const message = messageOf(error);
  const reason = readField(error, 'reason');
  const type = readField(error, 'type');
  const lower = message.toLowerCase();
  const credentials = lower.includes('invalid credentials');
  const invalidToken =
    type === 'user_invalid_token' ||
    type === 'user_invalid_credentials' ||
    lower.includes('invalid token');

  if (
    message === RESET_LINK_EXPIRED_MESSAGE ||
    REJECTED_REASONS.has(reason) ||
    credentials ||
    invalidToken
  ) {
    return RESET_LINK_EXPIRED_MESSAGE;
  }

  if (message.trim()) return message;
  return GENERIC_RESET_FAILURE;
}
