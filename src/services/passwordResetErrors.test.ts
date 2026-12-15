import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  mapPasswordResetScreenError,
  RESET_LINK_EXPIRED_MESSAGE,
} from './passwordResetErrors';
import { mapPasswordResetScreenError as mapAdminPasswordResetScreenError } from '../../admin/src/lib/passwordResetErrors';

const CREDENTIALS = 'Invalid credentials. Please check the email and password.';

const rejected = [
  new Error(RESET_LINK_EXPIRED_MESSAGE),
  new Error(CREDENTIALS),
  { message: CREDENTIALS, type: 'user_invalid_credentials', code: 401 },
  { message: 'Invalid token passed in the request.', type: 'user_invalid_token', code: 401 },
  { message: 'Token already used', reason: 'used' },
  { message: 'Token has expired', reason: 'expired' },
  { reason: 'wrong_secret' },
  { reason: 'link_rejected', message: 'something else' },
];

test('create-new-password maps used, expired, wrong secret, and invalid credentials to one sentence', () => {
  for (const error of rejected) {
    assert.equal(mapPasswordResetScreenError(error), RESET_LINK_EXPIRED_MESSAGE);
    assert.equal(mapAdminPasswordResetScreenError(error), RESET_LINK_EXPIRED_MESSAGE);
  }
  assert.equal(
    RESET_LINK_EXPIRED_MESSAGE,
    'This reset link has expired or was already used. Request a new one.'
  );
});

test('other reset failures stay specific and never become the credentials sentence', () => {
  assert.equal(mapPasswordResetScreenError(new Error('Network request failed')), 'Network request failed');
  assert.equal(mapPasswordResetScreenError(null), 'Failed to reset password. Please try again.');
  assert.equal(
    mapPasswordResetScreenError({ reason: 'password_update_failed', message: 'Failed to reset password. Please try again.' }),
    'Failed to reset password. Please try again.'
  );
  assert.equal(mapPasswordResetScreenError(CREDENTIALS).includes('Invalid credentials'), false);
});

test('both reset screens use the mapper and offer Forgot Password after a dead link', () => {
  const root = path.join(__dirname, '../..');
  const mobile = fs.readFileSync(path.join(root, 'src/navigation/screens/CreateNewPassword.tsx'), 'utf8');
  const admin = fs.readFileSync(path.join(root, 'admin/src/pages/CreateNewPassword.tsx'), 'utf8');
  const mobileAuth = fs.readFileSync(path.join(root, 'src/services/auth.service.ts'), 'utf8');
  const adminAuth = fs.readFileSync(path.join(root, 'admin/src/lib/auth.ts'), 'utf8');

  assert.match(mobile, /mapPasswordResetScreenError/);
  assert.match(mobile, /RESET_LINK_EXPIRED_MESSAGE/);
  assert.match(mobile, /navigation\.navigate\(ScreenNames\.FORGOT_PASSWORD\)/);
  assert.match(mobile, /At least 1 capital letter/);
  assert.match(mobile, /At least 1 numerical value/);
  assert.match(mobile, /At least 1 special character/);
  assert.match(mobile, /Minimum 8 characters/);
  assert.match(mobile, /Passwords match/);
  assert.equal(mobile.includes('showAppwriteError'), false);

  assert.match(admin, /mapPasswordResetScreenError/);
  assert.match(admin, /linkUnusable/);
  assert.match(admin, /to="\/forgot-password"/);

  for (const source of [mobileAuth, adminAuth]) {
    const start = source.indexOf('export const updatePasswordRecovery');
    const end = source.indexOf('export const isAuthenticated', start);
    const adminEnd = source.indexOf('export const updateEmail', start);
    const body = source.slice(start, end > start ? end : adminEnd);
    assert.match(body, /action:\s*'confirm'/);
    assert.equal(body.includes('createSession'), false);
    assert.equal(body.includes('oldPassword'), false);
    assert.equal(body.includes('.updatePassword'), false);
  }
});
