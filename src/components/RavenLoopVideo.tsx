import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useEventListener } from 'expo';
import { useVideoPlayer, VideoView, type VideoPlayer } from 'expo-video';
import {
  applyRavenLoopPlayback,
  isRavenLoopPlaybackFailure,
  shouldHandoffIosLoop,
  usesNativeGaplessLoop,
} from './ravenLoopPlayback';

const SOURCE = require('../assets/raven-push-loop.mp4');

type Slot = 0 | 1;

function configure(player: VideoPlayer, options: { loop: boolean; autoplay: boolean; observeTime: boolean }) {
  applyRavenLoopPlayback(player, options);
}

/**
 * Full-screen muted cover loop. Falls back by calling onError if the file
 * cannot play; the screen keeps the static raven in that case.
 */
export function RavenLoopVideo({ onError, onReady }: { onError: () => void; onReady: () => void }) {
  const gapless = usesNativeGaplessLoop(Platform.OS);
  const reportedFailure = useRef(false);
  const reportedReady = useRef(false);
  const frontRef = useRef<Slot>(0);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [front, setFront] = useState<Slot>(0);
  const [visible, setVisible] = useState(false);

  const reportFailure = useCallback(() => {
    if (reportedFailure.current) return;
    reportedFailure.current = true;
    onError();
  }, [onError]);

  const reportReady = useCallback(() => {
    if (reportedReady.current) return;
    reportedReady.current = true;
    setVisible(true);
    onReady();
  }, [onReady]);

  const player = useVideoPlayer(SOURCE, (instance) => {
    configure(instance, { loop: gapless, autoplay: true, observeTime: !gapless });
  });
  const handoffPlayer = useVideoPlayer(gapless ? null : SOURCE, (instance) => {
    configure(instance, { loop: false, autoplay: false, observeTime: !gapless });
  });

  const handoffFrom = useCallback(
    (from: Slot) => {
      if (gapless || frontRef.current !== from) return;
      const to: Slot = from === 0 ? 1 : 0;
      const next = to === 0 ? player : handoffPlayer;
      const prev = from === 0 ? player : handoffPlayer;
      frontRef.current = to;
      setFront(to);
      next.play();
      if (resetTimer.current) clearTimeout(resetTimer.current);
      resetTimer.current = setTimeout(() => {
        prev.pause();
        prev.currentTime = 0;
      }, 100);
    },
    [gapless, handoffPlayer, player]
  );

  useEventListener(player, 'statusChange', ({ status }) => {
    if (status === 'readyToPlay') reportReady();
    if (isRavenLoopPlaybackFailure(status)) reportFailure();
  });
  useEventListener(handoffPlayer, 'statusChange', ({ status }) => {
    if (!gapless && isRavenLoopPlaybackFailure(status)) reportFailure();
  });
  useEventListener(player, 'timeUpdate', ({ currentTime }) => {
    if (!gapless && shouldHandoffIosLoop(currentTime, player.duration)) handoffFrom(0);
  });
  useEventListener(handoffPlayer, 'timeUpdate', ({ currentTime }) => {
    if (!gapless && shouldHandoffIosLoop(currentTime, handoffPlayer.duration)) handoffFrom(1);
  });
  useEventListener(player, 'playToEnd', () => {
    if (!gapless) handoffFrom(0);
  });
  useEventListener(handoffPlayer, 'playToEnd', () => {
    if (!gapless) handoffFrom(1);
  });

  useEffect(() => {
    if (player.status === 'readyToPlay') reportReady();
    if (isRavenLoopPlaybackFailure(player.status)) reportFailure();
    if (!gapless && isRavenLoopPlaybackFailure(handoffPlayer.status)) reportFailure();
    return () => {
      if (resetTimer.current) clearTimeout(resetTimer.current);
    };
  }, [gapless, handoffPlayer, player, reportFailure, reportReady]);

  const viewProps = {
    contentFit: 'cover' as const,
    nativeControls: false,
    allowsFullscreen: false,
    allowsPictureInPicture: false,
    playsInline: true,
    surfaceType: 'textureView' as const,
  };

  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.fill, visible ? null : styles.hidden]}
    >
      <VideoView player={player} style={[styles.fill, { zIndex: front === 0 ? 2 : 1 }]} {...viewProps} />
      {gapless ? null : (
        <VideoView
          player={handoffPlayer}
          style={[styles.fill, { zIndex: front === 1 ? 2 : 1 }]}
          {...viewProps}
        />
      )}
    </View>
  );
}

type BoundaryProps = {
  onError: () => void;
  children: React.ReactNode;
};

type BoundaryState = { failed: boolean };

export class RavenLoopVideoBoundary extends React.Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { failed: false };

  static getDerivedStateFromError(): BoundaryState {
    return { failed: true };
  }

  componentDidCatch(): void {
    this.props.onError();
  }

  render(): React.ReactNode {
    if (this.state.failed) return null;
    return this.props.children;
  }
}

const styles = StyleSheet.create({
  fill: {
    ...StyleSheet.absoluteFillObject,
  },
  hidden: {
    opacity: 0,
  },
});
