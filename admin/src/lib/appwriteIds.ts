// Env value first, then a known ID. Same rule as the access-code fallbacks:
// a non-empty env value always wins, and names without a known ID stay empty.
//
// Sources:
// - VITE_APPWRITE_PASSWORD_RESET_FUNCTION_ID → live Appwrite function list
// - VITE_APPWRITE_PROJECT_ID → appwrite.config.json projectId
// - VITE_APPWRITE_INVITATION_ACCESS_FUNCTION_ID → appwrite.config.json functions.$id
// Database and storage bucket IDs are not in the repo, so they are omitted.

export const ADMIN_APPWRITE_ID_FALLBACKS = {
  VITE_APPWRITE_PASSWORD_RESET_FUNCTION_ID: '6a9567c1001f9111cf5f',
  VITE_APPWRITE_PROJECT_ID: '690e3baa001394c27759',
  VITE_APPWRITE_INVITATION_ACCESS_FUNCTION_ID: 'invitation-access',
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
