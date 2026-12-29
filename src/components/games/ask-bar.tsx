import { useCallback, useRef, useState } from 'react';
import { useWindowDimensions, View, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewInstance } from 'react-native';
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { createStyles } from '@/theme/styles';
import { colors, gutter, radius, space } from '@/theme/tokens';

/**
 * The price and the next step, pinned to the bottom until the form itself is on screen. Tapping it
 * scrolls to the form.
 */
export function useAskBar(onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => void) {
  const scroller = useRef<ScrollViewInstance>(null);
  const formY = useRef(0);
  const [reached, setReached] = useState(false);
  const { height } = useWindowDimensions();
  return {
    scroller,
    reached,
    onFormLayout: useCallback((y: number) => {
      formY.current = y;
      // Tall screens show the form without scrolling.
      if (height > y + 420) setReached(true);
    }, [height]),
    onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      onScroll(e);
      const { contentOffset, layoutMeasurement } = e.nativeEvent;
      const now = contentOffset.y + layoutMeasurement.height > formY.current + 160;
      if (now !== reached) setReached(now);
    },
    toForm: () => scroller.current?.scrollTo({ y: Math.max(0, formY.current - space[3]), animated: true }),
  };
}

export function AskBar({ label, value, cta, onPress }: { label: string; value: string; cta: string; onPress: () => void }) {
  const insets = useSafeAreaInsets();
  return (
    <Animated.View entering={FadeInDown.duration(200)} exiting={FadeOutDown.duration(160)} style={[styles.bar, { paddingBottom: insets.bottom + space[3] }]}>
      <View style={styles.text}>
        <Text variant="caption" color={colors.textOnDarkMuted}>
          {label}
        </Text>
        <Text variant="title" color={colors.textOnDark}>
          {value}
        </Text>
      </View>
      <Button small label={cta} onPress={onPress} style={styles.btn} />
    </Animated.View>
  );
}

const styles = createStyles(() => ({
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    paddingHorizontal: gutter,
    paddingTop: space[3],
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    backgroundColor: colors.inverse,
  },
  text: { flex: 1, minWidth: 0 },
  btn: { minHeight: 48, paddingHorizontal: space[5] },
}));
