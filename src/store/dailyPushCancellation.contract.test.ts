import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

function methodBody(source: string, name: string): string {
  const token = `${name}: async () => {`;
  const start = source.indexOf(token);
  assert.ok(start >= 0, `missing ${name}`);
  let depth = 0;
  for (let i = start + token.length - 1; i < source.length; i++) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`unterminated ${name}`);
}

describe('daily push cancellation on account end', () => {
  const auth = fs.readFileSync(path.join(__dirname, 'authStore.ts'), 'utf8');
  const scheduler = fs.readFileSync(
    path.join(__dirname, '../services/dailyPushScheduler.service.ts'),
    'utf8'
  );

  it('cancels scheduled messages on sign-out, including the failure path', () => {
    const signOut = methodBody(auth, 'signOut');
    const catchAt = signOut.indexOf('} catch');
    assert.ok(catchAt > 0);
    assert.match(signOut.slice(0, catchAt), /cancelScheduledDailyPushes\(\)/);
    assert.match(signOut.slice(catchAt), /cancelScheduledDailyPushes\(\)/);
    assert.match(signOut, /resetPushNotificationState\(\)/);
  });

  it('cancels scheduled messages after the account is deleted even if store logout fails', () => {
    const deleteAccount = methodBody(auth, 'deleteAccount');
    const deletedAt = deleteAccount.indexOf('authService.deleteAccount()');
    const cancelAt = deleteAccount.indexOf('cancelScheduledDailyPushes()');
    assert.ok(deletedAt > 0);
    assert.ok(cancelAt > deletedAt);
    assert.match(deleteAccount, /logOut\(\)\)\.catch/);
    assert.match(deleteAccount, /cancelScheduledDailyPushes\(\)\.catch/);
    assert.match(deleteAccount, /resetPushNotificationState\(\)/);
  });

  it('clears every scheduled local notification and does not queue a new one', () => {
    assert.match(scheduler, /cancelAllScheduledNotificationsAsync/);
    assert.match(scheduler, /setScheduledNotificationIds\(\[\]\)/);
    assert.equal(scheduler.includes('scheduleNotificationAsync'), false);
    assert.equal(scheduler.includes('getDailyPushDeliveryTime'), false);
  });
});
