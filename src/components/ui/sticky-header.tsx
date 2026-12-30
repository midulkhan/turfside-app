import { useCallback, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View, type NativeScrollEvent, type NativeSyntheticEvent, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { interpolateColor, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { usePageSide } from '@/lib/layout';
import { colors, withAlpha } from '@/theme/tokens';
import { createStyles } from '@/theme/styles';

/**
 * Tracks whether a scroller has left the top. Pass `onScroll` to any
 * ScrollView / FlashList; `progress` eases 0 → 1 on the UI thread.
 * JS only runs when the threshold is crossed, so scrolling stays smooth.
 */
export function useScrolled(threshold = 6) {
  const progress = useSharedValue(0);
  const past = useRef(false);
  const [isScrolled, setIsScrolled] = useState(false); // for things that can't animate (e.g. swapping a variant)
  /** Set "scrolled past the threshold" directly (for screens that track scroll on the UI thread). */
  const setPast = useCallback(
    (now: boolean) => {
      if (now === past.current) return;
      past.current = now;
      setIsScrolled(now);
      progress.set(withTiming(now ? 1 : 0, { duration: 180 }));
    },
    [progress],
  );
  const onScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => setPast(e.nativeEvent.contentOffset.y > threshold),
    [setPast, threshold],
  );
  return { progress, onScroll, isScrolled, setPast };
}

/**
 * Header that stays put while the content scrolls: see-through at the top,
 * white with a hairline once the user scrolls. It also covers the status bar
 * area (pass `safeTop={false}` if the screen already pads for it).
 */
export function StickyHeader({
  progress,
  children,
  style,
  safeTop = true,
  from = withAlpha(colors.bg, 0),
  floating,
}: {
  progress: SharedValue<number>;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  safeTop?: boolean;
  /** Background at rest (default: see-through, so the page's stripes run on behind it). */
  from?: string;
  /** Overlay the content (e.g. over a photo) instead of sitting above it. */
  floating?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const side = usePageSide(); // tablets: the bar's colour and line run the whole width of the window
  // Plain strings for the worklet (read at render, so they follow the active theme).
  const to = colors.surface;
  const line = colors.border;
  const lineOff = withAlpha(colors.border, 0);
  const anim = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(progress.get(), [0, 1], [from, to]),
    borderBottomColor: interpolateColor(progress.get(), [0, 1], [lineOff, line]),
  }));
  return (
    <View style={[styles.base, floating && styles.floating, { paddingTop: safeTop ? insets.top : 0 }]}>
      <Animated.View pointerEvents="none" style={[styles.back, { left: -side, right: -side }, anim]} />
      {/* `style` goes on an inner view so a screen's own padding can never cancel the status-bar inset. */}
      <View style={style}>{children}</View>
    </View>
  );
}

const styles = createStyles(() => ({
  base: { zIndex: 10 },
  back: { position: 'absolute', top: 0, bottom: 0, borderBottomWidth: StyleSheet.hairlineWidth },
  floating: { position: 'absolute', left: 0, right: 0, top: 0 },
}));
