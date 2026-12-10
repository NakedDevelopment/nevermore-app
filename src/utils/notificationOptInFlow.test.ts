import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { finishNotificationPrompt } from './notificationOptInFlow';

describe('finishNotificationPrompt', () => {
  it('schedules only after allow, and still finishes when scheduling throws', async () => {
    let scheduled = 0;
    let cleared = 0;
    const result = await finishNotificationPrompt({
      requestPermission: async () => true,
      onAllowed: async () => {
        scheduled += 1;
        throw new Error('local schedule failed');
      },
      onDeclined: async () => {
        cleared += 1;
      },
    });
    assert.equal(result, 'allowed');
    assert.equal(scheduled, 1);
    assert.equal(cleared, 0);
  });

  it('does not schedule when the system prompt is denied', async () => {
    let scheduled = 0;
    let cleared = 0;
    const result = await finishNotificationPrompt({
      requestPermission: async () => false,
      onAllowed: async () => {
        scheduled += 1;
      },
      onDeclined: async () => {
        cleared += 1;
      },
    });
    assert.equal(result, 'declined');
    assert.equal(scheduled, 0);
    assert.equal(cleared, 1);
  });

  it('treats a permission failure as a decline and still resolves', async () => {
    let cleared = 0;
    const result = await finishNotificationPrompt({
      requestPermission: async () => {
        throw new Error('OneSignal registration failed');
      },
      onAllowed: async () => {
        throw new Error('should not schedule');
      },
      onDeclined: async () => {
        cleared += 1;
        throw new Error('cancel failed');
      },
    });
    assert.equal(result, 'declined');
    assert.equal(cleared, 1);
  });
});

describe('notification opt-in screen wiring', () => {
  const screen = fs.readFileSync(
    path.join(__dirname, '../navigation/screens/NotificationOptIn.tsx'),
    'utf8'
  );

  it('sends allow and deny home, and Not now cancels instead of scheduling', () => {
    const enableStart = screen.indexOf('const handleEnableNotifications');
    const notNowStart = screen.indexOf('const handleNotNow');
    const enable = screen.slice(enableStart, notNowStart);
    const notNow = screen.slice(notNowStart, screen.indexOf('return (', notNowStart));

    assert.match(enable, /finishNotificationPrompt/);
    assert.match(enable, /syncDailyPushScheduleFromState/);
    assert.match(enable, /finishToHome\(\)/);
    assert.equal(notNow.includes('syncDailyPushScheduleFromState'), false);
    assert.match(notNow, /cancelScheduledDailyPushes/);
    assert.match(notNow, /finishToHome\(\)/);
    assert.match(screen, /Not now/);
    assert.match(screen, /Yes, remind me/);
    assert.match(screen, /A LITTLE NUDGE/);
    assert.match(screen, /NOT A LECTURE/);
    assert.equal(screen.includes('copyScrim'), false);
    assert.equal(screen.includes('variant="secondary"'), false);
    assert.equal(screen.includes('Turn on notifications'), false);
  });
});
