// Env value first, then a known ID. Same rule as the access-code fallbacks:
// a non-empty env value always wins, and names without a known ID stay empty.
//
// Sources (repo only):
// - VITE_APPWRITE_PASSWORD_RESET_FUNCTION_ID → functions/send-password-reset-email
// - VITE_APPWRITE_PROJECT_ID → appwrite.config.json projectId
// Database and storage bucket IDs are not in the repo, so they are omitted.

export const ADMIN_APPWRITE_ID_FALLBACKS = {
  VITE_APPWRITE_PASSWORD_RESET_FUNCTION_ID: 'send-password-reset-email',
  VITE_APPWRITE_PROJECT_ID: '690e3baa001394c27759',
} as const;

export type AdminAppwriteIdName = keyof typeof ADMIN_APPWRITE_ID_FALLBACKS;

export function resolveAdminAppwriteId(
  name: string,
  envValue: string | undefined | null
): string {
  if (typeof envValue === 'string' && envValue.length > 0) {
    return envValue;
  }
  return ADMIN_APPWRITE_ID_FALLBACKS[name as AdminAppwriteIdName] ?? '';
}
