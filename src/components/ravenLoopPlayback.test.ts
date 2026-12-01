import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  IOS_LOOP_HANDOFF_LEAD_SECONDS,
  RAVEN_LOOP_PLAYBACK,
  applyRavenLoopPlayback,
  isRavenLoopPlaybackFailure,
  shouldHandoffIosLoop,
  usesNativeGaplessLoop,
  type RavenLoopPlayerControls,
} from './ravenLoopPlayback';

function fakePlayer(): RavenLoopPlayerControls & { played: number } {
  return {
    muted: false,
    volume: 1,
    audioMixingMode: 'auto',
    showNowPlayingNotification: true,
    staysActiveInBackground: true,
    allowsExternalPlayback: true,
    loop: false,
    timeUpdateEventInterval: 0,
    played: 0,
    play() {
      this.played += 1;
    },
  };
}

describe('raven loop playback', () => {
  it('stays muted and mixes with other audio so it does not take the session', () => {
    assert.equal(RAVEN_LOOP_PLAYBACK.muted, true);
    assert.equal(RAVEN_LOOP_PLAYBACK.volume, 0);
    assert.equal(RAVEN_LOOP_PLAYBACK.audioMixingMode, 'mixWithOthers');
    assert.equal(RAVEN_LOOP_PLAYBACK.showNowPlayingNotification, false);
    assert.equal(RAVEN_LOOP_PLAYBACK.staysActiveInBackground, false);

    const player = fakePlayer();
    applyRavenLoopPlayback(player, { loop: true, autoplay: true, observeTime: false });
    assert.equal(player.muted, true);
    assert.equal(player.volume, 0);
    assert.equal(player.audioMixingMode, 'mixWithOthers');
    assert.equal(player.showNowPlayingNotification, false);
    assert.equal(player.staysActiveInBackground, false);
    assert.equal(player.allowsExternalPlayback, false);
    assert.equal(player.loop, true);
    assert.equal(player.timeUpdateEventInterval, 0);
    assert.equal(player.played, 1);
  });

  it('uses the native gapless loop on Android and web, and observes time on iOS', () => {
    assert.equal(usesNativeGaplessLoop('android'), true);
    assert.equal(usesNativeGaplessLoop('web'), true);
    assert.equal(usesNativeGaplessLoop('ios'), false);

    const player = fakePlayer();
    applyRavenLoopPlayback(player, { loop: false, autoplay: false, observeTime: true });
    assert.equal(player.loop, false);
    assert.equal(player.played, 0);
    assert.equal(player.timeUpdateEventInterval, IOS_LOOP_HANDOFF_LEAD_SECONDS / 2);
  });

  it('hands off the iOS loop only inside the lead window', () => {
    const duration = 6.033333;
    const threshold = duration - IOS_LOOP_HANDOFF_LEAD_SECONDS;
    assert.equal(shouldHandoffIosLoop(threshold - 0.001, duration), false);
    assert.equal(shouldHandoffIosLoop(threshold, duration), true);
    assert.equal(shouldHandoffIosLoop(duration, duration), true);
    assert.equal(shouldHandoffIosLoop(0, duration), false);
    assert.equal(shouldHandoffIosLoop(-1, duration), false);
    assert.equal(shouldHandoffIosLoop(1, 0), false);
    assert.equal(shouldHandoffIosLoop(1, Number.NaN), false);
    assert.equal(shouldHandoffIosLoop(Number.NaN, duration), false);
  });

  it('treats only the error status as a failed load', () => {
    assert.equal(isRavenLoopPlaybackFailure('error'), true);
    assert.equal(isRavenLoopPlaybackFailure('idle'), false);
    assert.equal(isRavenLoopPlaybackFailure('loading'), false);
    assert.equal(isRavenLoopPlaybackFailure('readyToPlay'), false);
  });
});
