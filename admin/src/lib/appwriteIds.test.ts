import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ADMIN_APPWRITE_ID_FALLBACKS, resolveAdminAppwriteId } from './appwriteIds.ts';

describe('resolveAdminAppwriteId', () => {
  it('uses the known ID when the env value is missing or empty', () => {
    assert.equal(
      resolveAdminAppwriteId('VITE_APPWRITE_PASSWORD_RESET_FUNCTION_ID', undefined),
      '6a9567c1001f9111cf5f'
    );
    assert.equal(
      resolveAdminAppwriteId('VITE_APPWRITE_PASSWORD_RESET_FUNCTION_ID', null),
      ADMIN_APPWRITE_ID_FALLBACKS.VITE_APPWRITE_PASSWORD_RESET_FUNCTION_ID
    );
    assert.equal(
      resolveAdminAppwriteId('VITE_APPWRITE_PASSWORD_RESET_FUNCTION_ID', ''),
      '6a9567c1001f9111cf5f'
    );
    assert.equal(
      resolveAdminAppwriteId('VITE_APPWRITE_PROJECT_ID', undefined),
      '690e3baa001394c27759'
    );
    assert.equal(resolveAdminAppwriteId('VITE_APPWRITE_PROJECT_ID', ''), '690e3baa001394c27759');
    assert.equal(
      resolveAdminAppwriteId('VITE_APPWRITE_INVITATION_ACCESS_FUNCTION_ID', undefined),
      'invitation-access'
    );
    assert.equal(
      resolveAdminAppwriteId('VITE_APPWRITE_INVITATION_ACCESS_FUNCTION_ID', ''),
      ADMIN_APPWRITE_ID_FALLBACKS.VITE_APPWRITE_INVITATION_ACCESS_FUNCTION_ID
    );
  });

  it('lets a non-empty env value win', () => {
    assert.equal(
      resolveAdminAppwriteId('VITE_APPWRITE_PASSWORD_RESET_FUNCTION_ID', 'from-env'),
      'from-env'
    );
    assert.equal(resolveAdminAppwriteId('VITE_APPWRITE_PROJECT_ID', 'project-from-env'), 'project-from-env');
    assert.equal(
      resolveAdminAppwriteId('VITE_APPWRITE_INVITATION_ACCESS_FUNCTION_ID', 'from-env'),
      'from-env'
    );
  });

  it('does not invent fallbacks for IDs that are not in the map', () => {
    assert.equal(resolveAdminAppwriteId('VITE_APPWRITE_DATABASE_ID', undefined), '');
    assert.equal(resolveAdminAppwriteId('VITE_APPWRITE_DATABASE_ID', ''), '');
    assert.equal(resolveAdminAppwriteId('VITE_APPWRITE_STORAGE_BUCKET_ID', undefined), '');
    assert.equal(resolveAdminAppwriteId('VITE_APPWRITE_ENDPOINT', undefined), '');
    assert.equal(resolveAdminAppwriteId('VITE_APPWRITE_INVITATION_FUNCTION_ID', undefined), '');
  });
});
