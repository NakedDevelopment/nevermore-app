// Code-level fallbacks for IDs that are not in the committed .env or the EAS
// production env. A non-empty env value always wins.
// The email invitation, magic-url, and password-reset function IDs are
// intentionally absent: those are already in the build.
// invitation-access is pinned in appwrite.config.json and is not in .env.

export const INVITATION_ACCESS_FUNCTION_FALLBACK = 'invitation-access';

export const ACCESS_CODE_ID_FALLBACKS = {
  APPWRITE_ACCESS_CODES_COLLECTION_ID: 'access_codes',
  APPWRITE_ACCESS_CODE_REDEMPTIONS_COLLECTION_ID: 'access_code_redemptions',
  APPWRITE_ACCESS_CODE_REDEMPTION_FUNCTION_ID: 'redeem-access-code',
  APPWRITE_VALIDATE_CODE_FUNCTION_ID: 'validate-redemption-code',
} as const;

export type AccessCodeIdName = keyof typeof ACCESS_CODE_ID_FALLBACKS;

export type ResolvedAccessCodeIds = {
  accessCodesCollectionId: string;
  accessCodeRedemptionsCollectionId: string;
  accessCodeRedemptionFunctionId: string;
  validateCodeFunctionId: string;
};

/** @env value if non-empty, otherwise process.env, otherwise undefined. */
export function readEnvValue(fromImport: string | undefined | null, name: string): string | undefined {
  if (typeof fromImport === 'string' && fromImport.length > 0) {
    return fromImport;
  }
  const fromProcess = typeof process !== 'undefined' ? process.env[name] : undefined;
  if (typeof fromProcess === 'string' && fromProcess.length > 0) {
    return fromProcess;
  }
  return undefined;
}

/**
 * Non-empty env value wins. Missing or empty uses ACCESS_CODE_ID_FALLBACKS.
 * Names that are not in that map resolve to '' so callers still fail closed.
 */
export function resolveAppwriteId(name: string, envValue: string | undefined | null): string {
  if (typeof envValue === 'string' && envValue.length > 0) {
    return envValue;
  }
  if (name === 'APPWRITE_INVITATION_ACCESS_FUNCTION_ID') {
    return INVITATION_ACCESS_FUNCTION_FALLBACK;
  }
  return ACCESS_CODE_ID_FALLBACKS[name as AccessCodeIdName] ?? '';
}

export function resolvedAccessCodeIds(
  env: Partial<Record<AccessCodeIdName, string | undefined | null>>
): ResolvedAccessCodeIds {
  return {
    accessCodesCollectionId: resolveAppwriteId(
      'APPWRITE_ACCESS_CODES_COLLECTION_ID',
      env.APPWRITE_ACCESS_CODES_COLLECTION_ID
    ),
    accessCodeRedemptionsCollectionId: resolveAppwriteId(
      'APPWRITE_ACCESS_CODE_REDEMPTIONS_COLLECTION_ID',
      env.APPWRITE_ACCESS_CODE_REDEMPTIONS_COLLECTION_ID
    ),
    accessCodeRedemptionFunctionId: resolveAppwriteId(
      'APPWRITE_ACCESS_CODE_REDEMPTION_FUNCTION_ID',
      env.APPWRITE_ACCESS_CODE_REDEMPTION_FUNCTION_ID
    ),
    validateCodeFunctionId: resolveAppwriteId(
      'APPWRITE_VALIDATE_CODE_FUNCTION_ID',
      env.APPWRITE_VALIDATE_CODE_FUNCTION_ID
    ),
  };
}

/** Same "… is not configured" check classify/redeem use. No-op when resolved. */
export function throwIfUnconfigured(varName: string, resolved: string | undefined | null): void {
  if (typeof resolved === 'string' && resolved.length > 0) {
    return;
  }
  throw new Error(`${varName} is not configured. Please check your .env file.`);
}

export function assertAccessCodeIdsConfigured(
  env: Partial<Record<AccessCodeIdName, string | undefined | null>> = {}
): ResolvedAccessCodeIds {
  const ids = resolvedAccessCodeIds(env);
  throwIfUnconfigured('APPWRITE_ACCESS_CODES_COLLECTION_ID', ids.accessCodesCollectionId);
  throwIfUnconfigured(
    'APPWRITE_ACCESS_CODE_REDEMPTIONS_COLLECTION_ID',
    ids.accessCodeRedemptionsCollectionId
  );
  throwIfUnconfigured(
    'APPWRITE_ACCESS_CODE_REDEMPTION_FUNCTION_ID',
    ids.accessCodeRedemptionFunctionId
  );
  throwIfUnconfigured('APPWRITE_VALIDATE_CODE_FUNCTION_ID', ids.validateCodeFunctionId);
  return ids;
}
