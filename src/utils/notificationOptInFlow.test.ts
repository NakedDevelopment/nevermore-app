import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { finishNotificationPrompt } from './notificationOptInFlow';
import {
  optInCopyBlockHeight,
  optInCopyMaxHeight,
  optInHeaderHeight,
  optInScaledType,
  OPT_IN_COPY_BOTTOM_FRACTION,
  OPT_IN_TYPE,
} from '../navigation/screens/notificationOptInLayout';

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
    assert.equal(enable.includes('scheduleNotificationAsync'), false);
    assert.match(enable, /finishToHome\(\)/);
    assert.equal(notNow.includes('syncDailyPushScheduleFromState'), false);
    assert.match(notNow, /cancelScheduledDailyPushes/);
    assert.match(notNow, /finishToHome\(\)/);
    assert.match(screen, /Yes, remind me/);
    assert.match(screen, />\s*Not now\s*</);
    assert.equal(screen.includes('variant="secondary"'), false);
    assert.equal(screen.includes('Turn on notifications'), false);
  });

  it('uses the deck copy and keeps it above the raven', () => {
    assert.match(screen, /NEVERMORE/);
    assert.match(screen, /A LITTLE NUDGE,\\nNOT A LECTURE/);
    assert.match(screen, /Nevermore doesn\\u2019t disappear into your phone\?/);
    assert.match(screen, /One reminder a day\. No spam\. No judgment\./);
    assert.equal(screen.includes('STAY CONNECTED'), false);
    assert.equal(screen.includes('One short message a day'), false);
    assert.equal(screen.includes('Turn on notifications'), false);
    assert.equal(screen.includes('copyScrim'), false);
    assert.match(screen, /Cinzel_600SemiBold/);
    assert.match(screen, /#8B5CF6/);
    assert.equal(OPT_IN_TYPE.titleSize, 32);
    assert.equal(OPT_IN_TYPE.bodySize, 18);
    assert.equal(OPT_IN_TYPE.smallSize, 14);
    assert.ok(OPT_IN_TYPE.titleSize > 24);
    assert.ok(OPT_IN_TYPE.smallSize < OPT_IN_TYPE.bodySize);
    assert.match(screen, /ScrollView/);
    assert.match(screen, /optInCopyMaxHeight/);
    assert.match(screen, /optInScaledType\(fontScale\)/);
    assert.match(screen, /allowFontScaling=\{false\}/);
    assert.equal(screen.includes('PixelRatio.getFontScale'), false);
    assert.equal(screen.includes('Dimensions.get'), false);
    assert.equal(screen.includes('numberOfLines'), false);
    assert.equal(screen.includes('adjustsFontSizeToFit'), false);

    const button = fs.readFileSync(path.join(__dirname, '../components/Button.tsx'), 'utf8');
    assert.match(button, /useWindowDimensions\(\)/);
    assert.match(button, /scaleDp\(/);
    assert.match(button, /allowFontScaling=\{false\}/);
    assert.equal(button.includes('adjustsFontSizeToFit'), false);
    assert.equal(button.includes('numberOfLines'), false);

    const atDefault = optInScaledType(1);
    const atLarge = optInScaledType(2);
    assert.equal(atDefault.scale, 1);
    assert.equal(atDefault.titleSize, OPT_IN_TYPE.titleSize);
    assert.equal(atDefault.headerSize, OPT_IN_TYPE.headerSize);
    assert.equal(atDefault.headerLetterSpacing, OPT_IN_TYPE.headerLetterSpacing);
    assert.equal(atDefault.bodySize, OPT_IN_TYPE.bodySize);
    assert.equal(atDefault.smallSize, OPT_IN_TYPE.smallSize);
    assert.equal(atDefault.notNowSize, OPT_IN_TYPE.notNowSize);
    assert.equal(atLarge.titleSize, OPT_IN_TYPE.titleSize * 2);
    assert.equal(atLarge.titleLineHeight, OPT_IN_TYPE.titleLineHeight * 2);
    assert.equal(atLarge.bodyLineHeight, OPT_IN_TYPE.bodyLineHeight * 2);
    assert.equal(atLarge.headerLetterSpacing, OPT_IN_TYPE.headerLetterSpacing * 2);
    assert.equal(atLarge.notNowLineHeight, OPT_IN_TYPE.notNowLineHeight * 2);
    assert.notEqual(atDefault.titleSize, atLarge.titleSize);
    assert.equal(optInScaledType(0).bodySize, OPT_IN_TYPE.bodySize);
    assert.equal(optInHeaderHeight(), optInHeaderHeight(1));
    assert.equal(
      optInHeaderHeight(2),
      OPT_IN_TYPE.headerPaddingVertical * 2 + OPT_IN_TYPE.headerLineHeight * 2
    );

    const video = fs.readFileSync(
      path.join(__dirname, '../components/RavenLoopVideo.tsx'),
      'utf8'
    );
    assert.match(video, /contentFit: 'cover'/);

    const phones = [
      { height: 667, topInset: 20 },
      { height: 852, topInset: 59 },
      { height: 932, topInset: 59 },
    ];
    for (const phone of phones) {
      const maxHeight = optInCopyMaxHeight(phone.height, phone.topInset + optInHeaderHeight());
      const bottom = phone.topInset + optInHeaderHeight() + maxHeight;
      assert.ok(bottom <= phone.height * OPT_IN_COPY_BOTTOM_FRACTION + 0.001);
      assert.ok(optInCopyBlockHeight(1) <= maxHeight);
    }
    const smallPhoneCap = optInCopyMaxHeight(667, 20 + optInHeaderHeight());
    assert.ok(optInCopyBlockHeight(3) > smallPhoneCap);
  });
});
