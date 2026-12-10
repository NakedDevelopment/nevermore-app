import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ACCESS_CODE_ID_FALLBACKS,
  INVITATION_ACCESS_FUNCTION_FALLBACK,
  assertAccessCodeIdsConfigured,
  readEnvValue,
  resolveAppwriteId,
  resolvedAccessCodeIds,
  throwIfUnconfigured,
} from './appwriteIds';

const ACCESS_CODE_NAMES = [
  'APPWRITE_ACCESS_CODES_COLLECTION_ID',
  'APPWRITE_ACCESS_CODE_REDEMPTIONS_COLLECTION_ID',
  'APPWRITE_ACCESS_CODE_REDEMPTION_FUNCTION_ID',
  'APPWRITE_VALIDATE_CODE_FUNCTION_ID',
] as const;

describe('resolveAppwriteId', () => {
  it('falls back when the env value is missing or empty', () => {
    for (const name of ACCESS_CODE_NAMES) {
      assert.equal(resolveAppwriteId(name, undefined), ACCESS_CODE_ID_FALLBACKS[name]);
      assert.equal(resolveAppwriteId(name, null), ACCESS_CODE_ID_FALLBACKS[name]);
      assert.equal(resolveAppwriteId(name, ''), ACCESS_CODE_ID_FALLBACKS[name]);
    }
    const ids = resolvedAccessCodeIds({});
    assert.deepEqual(ids, {
      accessCodesCollectionId: 'access_codes',
      accessCodeRedemptionsCollectionId: 'access_code_redemptions',
      accessCodeRedemptionFunctionId: 'redeem-access-code',
      validateCodeFunctionId: 'validate-redemption-code',
    });
  });

  it('lets a non-empty env value win', () => {
    assert.equal(resolveAppwriteId('APPWRITE_ACCESS_CODES_COLLECTION_ID', 'custom_codes'), 'custom_codes');
    assert.equal(
      resolveAppwriteId('APPWRITE_ACCESS_CODE_REDEMPTIONS_COLLECTION_ID', 'custom_redemptions'),
      'custom_redemptions'
    );
    assert.equal(
      resolveAppwriteId('APPWRITE_ACCESS_CODE_REDEMPTION_FUNCTION_ID', 'custom-redeem'),
      'custom-redeem'
    );
    assert.equal(resolveAppwriteId('APPWRITE_VALIDATE_CODE_FUNCTION_ID', 'custom-validate'), 'custom-validate');
    const ids = resolvedAccessCodeIds({
      APPWRITE_ACCESS_CODES_COLLECTION_ID: 'from-env',
      APPWRITE_VALIDATE_CODE_FUNCTION_ID: '',
    });
    assert.equal(ids.accessCodesCollectionId, 'from-env');
    assert.equal(ids.validateCodeFunctionId, 'validate-redemption-code');
  });

  it('falls back to the pinned invitation-access function id', () => {
    assert.equal(
      resolveAppwriteId('APPWRITE_INVITATION_ACCESS_FUNCTION_ID', undefined),
      INVITATION_ACCESS_FUNCTION_FALLBACK
    );
    assert.equal(resolveAppwriteId('APPWRITE_INVITATION_ACCESS_FUNCTION_ID', ''), 'invitation-access');
    assert.equal(resolveAppwriteId('APPWRITE_INVITATION_ACCESS_FUNCTION_ID', null), 'invitation-access');
    assert.equal(
      resolveAppwriteId('APPWRITE_INVITATION_ACCESS_FUNCTION_ID', 'from-env'),
      'from-env'
    );
  });

  it('does not invent fallbacks for other APPWRITE ids', () => {
    assert.equal(resolveAppwriteId('APPWRITE_INVITATION_FUNCTION_ID', undefined), '');
    assert.equal(resolveAppwriteId('APPWRITE_MAGIC_URL_FUNCTION_ID', ''), '');
    assert.equal(resolveAppwriteId('APPWRITE_PASSWORD_RESET_FUNCTION_ID', undefined), '');
    assert.equal(resolveAppwriteId('APPWRITE_ENDPOINT', undefined), '');
    assert.equal(resolveAppwriteId('APPWRITE_API_KEY', undefined), '');
  });
});

describe('readEnvValue', () => {
  it('prefers the @env import, then process.env', () => {
    const key = 'APPWRITE_ACCESS_CODES_COLLECTION_ID';
    const previous = process.env[key];
    process.env[key] = 'from-process';
    try {
      assert.equal(readEnvValue('from-import', key), 'from-import');
      assert.equal(readEnvValue('', key), 'from-process');
      assert.equal(readEnvValue(undefined, key), 'from-process');
    } finally {
      if (previous === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = previous;
      }
    }
    assert.equal(readEnvValue(undefined, key), undefined);
  });
});

describe('access-code config check', () => {
  it('does not throw "not configured" when the four env vars are absent', () => {
    const ids = assertAccessCodeIdsConfigured({});
    assert.equal(ids.accessCodeRedemptionFunctionId, 'redeem-access-code');
    assert.equal(ids.validateCodeFunctionId, 'validate-redemption-code');
    assert.doesNotThrow(() => throwIfUnconfigured('APPWRITE_VALIDATE_CODE_FUNCTION_ID', ids.validateCodeFunctionId));
    assert.doesNotThrow(() =>
      throwIfUnconfigured('APPWRITE_ACCESS_CODE_REDEMPTION_FUNCTION_ID', ids.accessCodeRedemptionFunctionId)
    );
  });

  it('still throws when a resolved id is empty', () => {
    assert.throws(
      () => throwIfUnconfigured('APPWRITE_VALIDATE_CODE_FUNCTION_ID', ''),
      /APPWRITE_VALIDATE_CODE_FUNCTION_ID is not configured/
    );
  });
});
