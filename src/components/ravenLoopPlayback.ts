/**
 * Playback contract for the notification opt-in raven loop.
 *
 * Android ExoPlayer REPEAT_MODE_ONE and the HTML video loop attribute replay
 * without clearing the last frame. expo-video on iOS seeks to zero when the
 * item ends, which flashes, so iOS swaps to a second player already showing
 * frame 0 a couple of frames before the end.
 */

export const RAVEN_LOOP_PLAYBACK = {
  muted: true,
  volume: 0,
  audioMixingMode: 'mixWithOthers' as const,
  showNowPlayingNotification: false,
  staysActiveInBackground: false,
  allowsExternalPlayback: false,
};

/** Two frames at 30 fps. Wide enough that a 30 Hz time update lands inside it. */
export const IOS_LOOP_HANDOFF_LEAD_SECONDS = 2 / 30;

export type RavenLoopPlayerControls = {
  muted: boolean;
  volume: number;
  audioMixingMode: 'mixWithOthers' | 'duckOthers' | 'auto' | 'doNotMix';
  showNowPlayingNotification: boolean;
  staysActiveInBackground: boolean;
  allowsExternalPlayback: boolean;
  loop: boolean;
  timeUpdateEventInterval: number;
  play: () => void;
};

export function usesNativeGaplessLoop(platform: string): boolean {
  return platform !== 'ios';
}

export function isRavenLoopPlaybackFailure(status: string): boolean {
  return status === 'error';
}

export function shouldHandoffIosLoop(currentTime: number, duration: number): boolean {
  if (!Number.isFinite(duration) || duration <= 0) return false;
  if (!Number.isFinite(currentTime) || currentTime < 0) return false;
  return currentTime >= duration - IOS_LOOP_HANDOFF_LEAD_SECONDS;
}

export function applyRavenLoopPlayback(
  player: RavenLoopPlayerControls,
  options: { loop: boolean; autoplay: boolean; observeTime: boolean }
): void {
  player.muted = RAVEN_LOOP_PLAYBACK.muted;
  player.volume = RAVEN_LOOP_PLAYBACK.volume;
  player.audioMixingMode = RAVEN_LOOP_PLAYBACK.audioMixingMode;
  player.showNowPlayingNotification = RAVEN_LOOP_PLAYBACK.showNowPlayingNotification;
  player.staysActiveInBackground = RAVEN_LOOP_PLAYBACK.staysActiveInBackground;
  player.allowsExternalPlayback = RAVEN_LOOP_PLAYBACK.allowsExternalPlayback;
  player.loop = options.loop;
  player.timeUpdateEventInterval = options.observeTime ? IOS_LOOP_HANDOFF_LEAD_SECONDS / 2 : 0;
  if (options.autoplay) {
    player.play();
  }
}
