import { useCallback, useEffect, useRef } from 'react';
import { View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { PressableScale } from '@/components/ui/pressable-scale';
import { Text } from '@/components/ui/text';
import { haptic } from '@/lib/haptics';
import { createStyles } from '@/theme/styles';
import { colors } from '@/theme/tokens';

const SLIDE = { duration: 260, easing: Easing.bezier(0.22, 1, 0.36, 1) };

type Item<T extends string> = { key: T; label: string; /** Read aloud instead of the label. */ hint?: string; badge?: number };

/** Page tabs: the open one is dark and bold with a dark line under it, which slides to the tab you tap. */
export function UnderlineTabs<T extends string>({ items, value, onChange }: { items: Item<T>[]; value: T; onChange: (key: T) => void }) {
  const at = useRef<Partial<Record<T, { x: number; w: number }>>>({});
  const x = useSharedValue(0);
  const w = useSharedValue(0);
  const line = useAnimatedStyle(() => ({ width: w.get(), transform: [{ translateX: x.get() }] }));

  const move = useCallback((key: T) => {
    const to = at.current[key];
    if (!to) return;
    const slide = w.get() > 0; // the first placement snaps; later moves slide
    x.set(slide ? withTiming(to.x, SLIDE) : to.x);
    w.set(slide ? withTiming(to.w, SLIDE) : to.w);
  }, [x, w]);
  // Also when a link or a button opened the tab.
  useEffect(() => move(value), [move, value]);

  return (
    <View style={styles.row} accessibilityRole="tablist">
      {items.map((t) => {
        const on = t.key === value;
        return (
          <PressableScale
            key={t.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={t.hint ?? t.label}
            hitSlop={{ top: 4, bottom: 4 }}
            onLayout={(e) => {
              const { x: left, width } = e.nativeEvent.layout;
              at.current[t.key] = { x: left, w: width };
              // The open label is bolder (a touch wider): keep the line exactly under it.
              if (on) move(t.key);
            }}
            onPress={() => {
              if (on) return;
              haptic.select();
              onChange(t.key);
            }}
            style={styles.tab}>
            <Text
              variant={on ? 'bodyStrong' : 'body'}
              color={on ? colors.text : colors.textMuted}
              style={[styles.text, on && styles.textOn]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
              maxFontSizeMultiplier={1.1}>
              {t.label}
            </Text>
            {t.badge ? (
              <View style={styles.badge}>
                <Text variant="caption" color={colors.charcoal} style={styles.badgeText} maxFontSizeMultiplier={1.1}>
                  {t.badge > 9 ? '9+' : t.badge}
                </Text>
              </View>
            ) : null}
          </PressableScale>
        );
      })}
      <Animated.View pointerEvents="none" style={[styles.line, line]} />
    </View>
  );
}

const styles = createStyles(() => ({
  row: { flexDirection: 'row', justifyContent: 'space-between', borderBottomWidth: 1, borderBottomColor: colors.borderStrong },
  tab: { flexShrink: 1, minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: 5 },
  text: { fontSize: 15, flexShrink: 1 },
  textOn: { fontFamily: 'Geist_700Bold' },
  line: { position: 'absolute', left: 0, bottom: -1, height: 3, borderRadius: 2, backgroundColor: colors.text },
  badge: { minWidth: 18, height: 18, paddingHorizontal: 4, borderRadius: 9, backgroundColor: colors.lime, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontSize: 11, lineHeight: 13, fontFamily: 'Geist_700Bold' },
}));
