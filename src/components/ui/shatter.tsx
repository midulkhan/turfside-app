import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';

import { colors } from '@/theme/tokens';

const COLS = 9;
const ROWS = 3;
/** Pieces on the right go first; the last ones start this far into the animation. */
const SWEEP = 0.4;

/** A repeatable "random" 0–1, so nothing changes between renders. */
const rnd = (n: number) => {
  const x = Math.sin(n * 127.1 + 11.7) * 43758.5453;
  return x - Math.floor(x);
};

type Piece = { fx: number; fy: number; dx: number; dy: number; size: number; turn: number; tint: 'ink' | 'lime' | 'line' };
const PIECES: Piece[] = Array.from({ length: COLS * ROWS }, (_, i) => ({
  fx: ((i % COLS) + 0.2 + rnd(i) * 0.6) / COLS,
  fy: (Math.floor(i / COLS) + 0.2 + rnd(i + 50) * 0.6) / ROWS,
  dx: 14 + rnd(i + 100) * 46,
  dy: -44 + rnd(i + 150) * 58,
  size: 5 + Math.round(rnd(i + 200) * 6),
  turn: (rnd(i + 250) - 0.5) * 240,
  tint: i % 5 === 0 ? 'lime' : i % 3 === 0 ? 'ink' : 'line',
}));

/**
 * A card breaking into small pieces that drift off and fade. 27 plain views on one shared value
 * (`progress`, 0 → 1), all on the UI thread; mount it only while it plays, over a card of `w` × `h`.
 */
export function Shatter({ progress, w, h }: { progress: SharedValue<number>; w: number; h: number }) {
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {PIECES.map((p, i) => (
        <Bit key={i} p={p} x={p.fx * w} y={p.fy * h} progress={progress} />
      ))}
    </View>
  );
}

function Bit({ p, x, y, progress }: { p: Piece; x: number; y: number; progress: SharedValue<number> }) {
  const style = useAnimatedStyle(() => {
    const t = Math.min(1, Math.max(0, (progress.get() - (1 - p.fx) * SWEEP) / (1 - SWEEP)));
    return {
      opacity: t === 0 ? 0 : 1 - t * t,
      transform: [{ translateX: p.dx * t }, { translateY: p.dy * t + 26 * t * t }, { rotate: `${p.turn * t}deg` }, { scale: 1 - 0.6 * t }],
    };
  });
  const backgroundColor = p.tint === 'lime' ? colors.lime : p.tint === 'ink' ? colors.ink : colors.borderStrong;
  return (
    <Animated.View
      style={[{ position: 'absolute', left: x - p.size / 2, top: y - p.size / 2, width: p.size, height: p.size, borderRadius: p.size * 0.3, backgroundColor }, style]}
    />
  );
}
