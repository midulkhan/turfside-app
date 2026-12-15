import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState } from 'react';
import { Animated, Easing, StyleSheet } from 'react-native';
import { SvgXml } from 'react-native-svg';

import { TS_MARK_SVG } from './logo-svg';

/** Same colour as the native splash (app.json → expo-splash-screen), so the hand-over is invisible. */
const BG = '#12171A';
const MARK_W = 132;
const MARK_H = (MARK_W * 540) / 801;

// The brand mark split in two (never redrawn): the letters, off-white on the dark splash, and the orange slash.
const [, letters, slash] = TS_MARK_SVG.match(/^(?:<svg[^>]*>)(<path[^>]*\/>)(<path[^>]*\/>)<\/svg>$/) ?? [];
const open = TS_MARK_SVG.slice(0, TS_MARK_SVG.indexOf('>') + 1);
const LETTERS_SVG = `${open}${(letters ?? '').replace('#161B1D', '#F2F4F1')}</svg>`;
const SLASH_SVG = `${open}${slash ?? ''}</svg>`;

/**
 * Opening animation over the app while it starts: the TurfSides mark rises in, the orange slash
 * lands, then everything fades into the app. It stays (holding the mark) until the app is ready.
 */
export function AnimatedSplash({ ready }: { ready: boolean }) {
  const [gone, setGone] = useState(false);
  const [intro, setIntro] = useState(false);
  const mark = useState(() => new Animated.Value(0))[0];
  const dash = useState(() => new Animated.Value(0))[0];
  const out = useState(() => new Animated.Value(1))[0];

  useEffect(() => {
    // The native splash is a plain background of the same colour: hand over at once.
    SplashScreen.hideAsync().catch(() => {});
    Animated.sequence([
      Animated.timing(mark, { toValue: 1, duration: 520, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
      Animated.timing(dash, { toValue: 1, duration: 300, easing: Easing.out(Easing.back(1.6)), useNativeDriver: true }),
      Animated.delay(180),
    ]).start(() => setIntro(true));
  }, [mark, dash]);

  useEffect(() => {
    if (!intro || !ready) return;
    Animated.timing(out, { toValue: 0, duration: 380, easing: Easing.in(Easing.quad), useNativeDriver: true }).start(() => setGone(true));
  }, [intro, ready, out]);

  if (gone) return null;
  return (
    <Animated.View pointerEvents={intro && ready ? 'none' : 'auto'} style={[StyleSheet.absoluteFill, styles.wrap, { opacity: out }]}>
      <Animated.View
        style={{
          width: MARK_W,
          height: MARK_H,
          opacity: mark,
          transform: [
            { translateY: mark.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) },
            { scale: Animated.multiply(mark.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1] }), out.interpolate({ inputRange: [0, 1], outputRange: [1.08, 1] })) },
          ],
        }}
      >
        <SvgXml xml={LETTERS_SVG} width={MARK_W} height={MARK_H} />
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            {
              opacity: dash,
              transform: [
                { translateX: dash.interpolate({ inputRange: [0, 1], outputRange: [18, 0] }) },
                { translateY: dash.interpolate({ inputRange: [0, 1], outputRange: [-18, 0] }) },
              ],
            },
          ]}
        >
          <SvgXml xml={SLASH_SVG} width={MARK_W} height={MARK_H} />
        </Animated.View>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({ wrap: { backgroundColor: BG, alignItems: 'center', justifyContent: 'center', zIndex: 100 } });
