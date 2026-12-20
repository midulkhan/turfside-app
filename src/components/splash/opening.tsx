import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';

import { ICON_BODY, ICON_SLASH, ICON_VIEWBOX } from '@/components/brand/paths';
import { palettes } from '@/theme/tokens';

/**
 * Same colour, logo and size as the native splash (app.json: a 160 pt square with the mark at 75%),
 * so the swap can't be seen. Dark in both themes: the native splash is drawn before the theme is known.
 */
const BG = palettes.dark.bg;
const W = 120;
const H = (W * 540) / 801;
const EXIT_MS = 240;

/**
 * Opening: the native splash shows the TS mark at once, then this takes over with the same mark.
 * While the app is still loading the orange slash moves; the moment the app is ready it fades into
 * the app. It never holds back an app that is ready.
 */
export function Opening({ appReady, onDone }: { appReady: boolean; onDone: () => void }) {
  const slide = useSharedValue(0);
  const exit = useSharedValue(0);

  useEffect(() => {
    const step = (to: number) => withTiming(to, { duration: 380, easing: Easing.inOut(Easing.cubic) });
    slide.set(withDelay(120, withRepeat(withSequence(step(1), step(0)), -1)));
  }, [slide]);

  useEffect(() => {
    if (!appReady) return;
    SplashScreen.hideAsync().catch(() => {});
    slide.set(withTiming(0, { duration: EXIT_MS / 2 }));
    exit.set(withTiming(1, { duration: EXIT_MS, easing: Easing.out(Easing.cubic) }));
    // A timer, not the animation's own callback: some Android builds never report the end.
    const t = setTimeout(onDone, EXIT_MS + 30);
    return () => clearTimeout(t);
  }, [appReady, exit, onDone, slide]);

  const fade = useAnimatedStyle(() => ({ opacity: 1 - exit.get() }));
  const mark = useAnimatedStyle(() => ({ transform: [{ scale: 1 + exit.get() * 0.18 }] }));
  // Along the slash's own slant, up and to the right.
  const slash = useAnimatedStyle(() => ({ transform: [{ translateX: slide.get() * 6 }, { translateY: slide.get() * -9 }] }));

  return (
    <Animated.View
      style={[styles.root, fade]}
      pointerEvents={appReady ? 'none' : 'auto'}
      // Drawn: lift the native splash off it.
      onLayout={() => requestAnimationFrame(() => void SplashScreen.hideAsync().catch(() => {}))}>
      <Animated.View style={[styles.mark, mark]} accessible accessibilityRole="image" accessibilityLabel="TurfSides">
        <View style={StyleSheet.absoluteFill}>
          <Svg width={W} height={H} viewBox={ICON_VIEWBOX}>
            <Path d={ICON_BODY} fill="#FFFFFF" />
          </Svg>
        </View>
        <Animated.View style={[StyleSheet.absoluteFill, slash]}>
          <Svg width={W} height={H} viewBox={ICON_VIEWBOX}>
            <Path d={ICON_SLASH} fill={palettes.dark.orange} />
          </Svg>
        </Animated.View>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: { ...StyleSheet.absoluteFill, backgroundColor: BG, zIndex: 100, alignItems: 'center', justifyContent: 'center' },
  mark: { width: W, height: H },
});
