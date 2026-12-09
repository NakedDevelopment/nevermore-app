import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

describe('OneSignal registration vs local permission', () => {
  it('asks for local permission after the remote registration attempt, not inside it', () => {
    const source = fs.readFileSync(path.join(import.meta.dirname, 'onesignal.service.ts'), 'utf8');
    const start = source.indexOf('export async function requestPushPermission');
    const end = source.indexOf('export function setDailyPushTags');
    const fn = source.slice(start, end);

    const remoteTry = fn.indexOf('try {');
    const remoteCatch = fn.indexOf('} catch');
    const localCall = fn.indexOf('return await requestLocalNotificationPermission()');

    assert.ok(remoteTry >= 0);
    assert.ok(remoteCatch > remoteTry);
    assert.ok(localCall > remoteCatch);
    assert.match(source, /must not block local scheduling/);
  });
});
