import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, Polygon, Stop, SvgXml } from 'react-native-svg';

import { TS_MARK_SVG } from '@/ui/logo-svg';

/** The dark app's own background, so opening it doesn't change colour. Same colour, logo and size as the native splash (app.json: a 160 pt square with the mark at 75%), so the swap can't be seen. */
const BG = '#0D1113';
const AMBER = '#F49F0D';
const W = 120;
const H = (W * 540) / 801;
const PATHS = TS_MARK_SVG.match(/<path[^>]*>/g) ?? [];
const SVG_OPEN = TS_MARK_SVG.slice(0, TS_MARK_SVG.indexOf('>') + 1);
const layer = (slash: boolean) =>
  `${SVG_OPEN}${PATHS.filter((p) => p.includes('#FF5A1F') === slash).join('')}</svg>`.replace('#161B1D', '#FFFFFF').replace('#FF5A1F', AMBER);
const LETTERS = layer(false);
const SLASH = layer(true);

const EXIT_MS = 240;

/**
 * Opening: the native splash shows the TS mark at once, then this takes over with the same mark drawn as SVG.
 * While the app is still loading the icon's stripes fade in, faintly, and the amber slash moves; the moment the
 * app is ready it stops and fades into the app. (The stripes can't be in the native splash: Android allows one flat colour.)
 * It never holds back an app that is ready.
 */
export function Opening({ appReady, onDone }: { appReady: boolean; onDone: () => void }) {
  const slide = useSharedValue(0);
  const exit = useSharedValue(0);
  const light = useSharedValue(0);

  useEffect(() => {
    const step = (to: number) => withTiming(to, { duration: 380, easing: Easing.inOut(Easing.cubic) });
    slide.set(withDelay(120, withRepeat(withSequence(step(1), step(0)), -1)));
    light.set(withTiming(1, { duration: 450, easing: Easing.out(Easing.quad) }));
  }, [light, slide]);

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
  const stripes = useAnimatedStyle(() => ({ opacity: light.get() }));
  // Along the slash's own slant, up and to the right.
  const slash = useAnimatedStyle(() => ({ transform: [{ translateX: slide.get() * 6 }, { translateY: slide.get() * -9 }] }));

  return (
    <Animated.View
      style={[styles.root, fade]}
      pointerEvents={appReady ? 'none' : 'auto'}
      // Drawn: lift the native splash off it.
      onLayout={() => requestAnimationFrame(() => void SplashScreen.hideAsync().catch(() => {}))}>
      <Animated.View style={[StyleSheet.absoluteFill, stripes]}>
        <Stripes />
      </Animated.View>
      <Animated.View style={[styles.mark, mark]} accessible accessibilityRole="image" accessibilityLabel="TurfSides Partner">
        <View style={StyleSheet.absoluteFill}>
          <SvgXml xml={LETTERS} width={W} height={H} />
        </View>
        <Animated.View style={[StyleSheet.absoluteFill, slash]}>
          <SvgXml xml={SLASH} width={W} height={H} />
        </Animated.View>
      </Animated.View>
    </Animated.View>
  );
}

/** The icon's diagonal bands of light: from the top right corner and the bottom left one, fading towards the logo. */
function Stripes() {
  const { width: w, height: h } = useWindowDimensions();
  const lean = 0.67; // how far a band moves left for each point down, as in the icon
  const len = h * 0.36;
  const band = (x: number, size: number) => `${x},0 ${x + size},0 ${x + size - len * lean},${len} ${x - len * lean},${len}`;
  const top = [band(w * 0.72, w * 0.16), band(w * 0.88, w * 0.3)];
  return (
    <Svg width={w} height={h}>
      <Defs>
        <LinearGradient id="down" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#FFFFFF" stopOpacity={0.07} />
          <Stop offset="1" stopColor="#FFFFFF" stopOpacity={0} />
        </LinearGradient>
      </Defs>
      {top.map((p) => (
        <Polygon key={p} points={p} fill="url(#down)" />
      ))}
      {top.map((p) => (
        <Polygon key={`b${p}`} points={p} fill="url(#down)" transform={`rotate(180 ${w / 2} ${h / 2})`} />
      ))}
    </Svg>
  );
}

const styles = StyleSheet.create({
  root: { ...StyleSheet.absoluteFill, backgroundColor: BG, zIndex: 100, alignItems: 'center', justifyContent: 'center' },
  mark: { width: W, height: H },
});
