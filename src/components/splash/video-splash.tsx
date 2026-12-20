import { useEventListener } from 'expo';
import { Image } from 'expo-image';
import * as SplashScreen from 'expo-splash-screen';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { createStyles } from '@/theme/styles';

const SOURCE = require('@/assets/video/splash.mp4');
const LAST_FRAME = require('@/assets/video/splash-end.webp'); // the video's final frame, as a still
const MAX_SPLASH_MS = 3500; // never trap the user if the video fails

/**
 * Animated splash: the native splash is plain white, then this white overlay
 * plays the logo reveal and fades out once the video ends AND the app is ready.
 * The video (1.5 s, 1024×576, 120 KB, white background) is bundled, so it never waits on the network.
 *
 * Hand-over: a video surface can't fade on Android, and when it's torn down
 * mid-fade it paints black. So a still of the last frame sits *under* the video from the
 * start (already decoded when it's needed), the video is removed only once that still has
 * loaded, and only then does the overlay fade. No gap, no pop.
 */
export function VideoSplash({ appReady, onDone }: { appReady: boolean; onDone: () => void }) {
  const [ended, setEnded] = useState(false);
  const [videoGone, setVideoGone] = useState(false);
  const [stillReady, setStillReady] = useState(false);
  const hidNative = useRef(false);

  const player = useVideoPlayer(SOURCE, (p) => {
    p.muted = true;
    p.loop = false;
    p.play();
  });

  const hideNative = () => {
    if (hidNative.current) return;
    hidNative.current = true;
    SplashScreen.hideAsync().catch(() => {});
  };
  /** Lift the native splash once the video is going; if it already ran on behind it, start over. */
  const reveal = () => {
    if (hidNative.current) return;
    hideNative();
    try {
      if (player.currentTime > 0.15) player.replay();
    } catch {}
  };

  useEventListener(player, 'playToEnd', () => setEnded(true));
  useEventListener(player, 'statusChange', ({ status }) => {
    if (status === 'error') {
      hideNative();
      setEnded(true);
    }
    // Android release builds don't reliably report the first rendered frame, which left the
    // native splash covering the whole animation. Lift it as soon as the video can play.
    if (status === 'readyToPlay') reveal();
  });
  useEventListener(player, 'playingChange', ({ isPlaying }) => {
    if (isPlaying) reveal();
  });

  useEffect(() => {
    const t = setTimeout(() => {
      hideNative();
      setEnded(true);
    }, MAX_SPLASH_MS);
    return () => clearTimeout(t);
  }, []);

  // finishing: the still covers the video → (60ms) video removed → fade out → unmounted.
  // The fade is a plain opacity animation and the unmount a timer, not an `exiting` layout
  // animation: on some Android builds those never complete and the white layer stayed on top.
  const finishing = ended && appReady;
  // The still must be on screen before the video goes, or Android shows a blank frame.
  const handOver = finishing && stillReady;
  const opacity = useSharedValue(1);
  useEffect(() => {
    if (!handOver) return;
    if (!videoGone) {
      player.pause();
      const t = setTimeout(() => setVideoGone(true), 50);
      return () => clearTimeout(t);
    }
    // Two frames with only the still on screen, then a soft fade into the app.
    const wait = setTimeout(() => {
      opacity.set(withTiming(0, { duration: 360, easing: Easing.out(Easing.cubic) }));
    }, 34);
    const t = setTimeout(onDone, 34 + 380);
    return () => {
      clearTimeout(wait);
      clearTimeout(t);
    };
  }, [handOver, videoGone, onDone, opacity, player]);
  // Never wait on the still for long: if it can't load, hand over anyway.
  useEffect(() => {
    if (!finishing || stillReady) return;
    const t = setTimeout(() => setStillReady(true), 400);
    return () => clearTimeout(t);
  }, [finishing, stillReady]);
  const fade = useAnimatedStyle(() => ({ opacity: opacity.get() }));

  return (
    <Animated.View style={[styles.root, fade]} pointerEvents={handOver && videoGone ? 'none' : 'auto'}>
      <View style={styles.videoWrap}>
        {/* Loaded (and decoded) from the start but invisible; it shows only at the hand-over,
            under the video's own last frame, so removing the video changes nothing on screen. */}
        <Image
          source={LAST_FRAME}
          style={[styles.still, { opacity: handOver ? 1 : 0 }]}
          contentFit="contain"
          transition={0}
          onLoad={() => setStillReady(true)}
          onError={() => setStillReady(true)}
        />
        {!videoGone ? (
          <VideoView
            player={player}
            style={styles.video}
            contentFit="contain"
            nativeControls={false}
            surfaceType="textureView"
            allowsPictureInPicture={false}
            onFirstFrameRender={hideNative}
          />
        ) : null}
      </View>
    </Animated.View>
  );
}

const styles = createStyles(() => ({
  root: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: '#FFFFFF',
    zIndex: 100,
    alignItems: 'center',
    justifyContent: 'center',
  },
  videoWrap: { width: '100%', aspectRatio: 16 / 9, maxWidth: 560 },
  video: { width: '100%', height: '100%', backgroundColor: '#FFFFFF' },
  still: { ...StyleSheet.absoluteFill, backgroundColor: '#FFFFFF' },
}));
