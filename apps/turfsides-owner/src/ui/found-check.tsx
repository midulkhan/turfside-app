import { useEffect, useState } from 'react';
import { Animated, Easing } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { useTheme } from './theme';

const AnimatedPath = Animated.createAnimatedComponent(Path);
const TICK = 'M8 12.5l2.8 2.8L16.2 9.6';
const TICK_LENGTH = 12;

/** A round check that pops in and then draws its tick: "ticket found". */
export function FoundCheck({ size = 44 }: { size?: number }) {
  const { c } = useTheme();
  const pop = useState(() => new Animated.Value(0))[0];
  const draw = useState(() => new Animated.Value(TICK_LENGTH))[0];

  useEffect(() => {
    Animated.sequence([
      Animated.spring(pop, { toValue: 1, friction: 6, tension: 140, useNativeDriver: true }),
      Animated.timing(draw, { toValue: 0, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: false }),
    ]).start();
  }, [pop, draw]);

  return (
    <Animated.View
      accessibilityRole="image"
      accessibilityLabel="Ticket found"
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: c.limeText,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pop,
        transform: [{ scale: pop.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }) }],
      }}
    >
      <Svg width={size * 0.62} height={size * 0.62} viewBox="0 0 24 24">
        <AnimatedPath d={TICK} stroke={c.card} strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" fill="none" strokeDasharray={TICK_LENGTH} strokeDashoffset={draw} />
      </Svg>
    </Animated.View>
  );
}
