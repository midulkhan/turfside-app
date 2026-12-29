import { CircleCheck } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeInUp, FadeOutUp } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Text } from '@/components/ui/text';
import { SHEET_MAX } from '@/lib/layout';
import { createStyles } from '@/theme/styles';
import { colors, gutter, radius, shadow, space } from '@/theme/tokens';

let seq = 0;
let show: ((t: { id: number; text: string } | null) => void) | null = null;

/** A short "it worked" message at the top of the screen, gone by itself. Problems use `Alert`. */
export const toast = (text: string) => show?.({ id: ++seq, text });

/** Mount once, at the root. */
export function ToastHost() {
  const insets = useSafeAreaInsets();
  const [t, setT] = useState<{ id: number; text: string } | null>(null);
  useEffect(() => {
    show = setT;
    return () => {
      show = null;
    };
  }, []);
  useEffect(() => {
    if (!t) return;
    const timer = setTimeout(() => setT(null), 3600);
    return () => clearTimeout(timer);
  }, [t]);
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.wrap, { paddingTop: insets.top + space[2] }]}>
      {t ? (
        <Animated.View key={t.id} entering={FadeInUp.duration(220)} exiting={FadeOutUp.duration(180)} style={[styles.toast, shadow.float]}>
          <CircleCheck size={20} color={colors.lime} strokeWidth={2.2} />
          <Text variant="labelStrong" color={colors.textOnDark} style={styles.text} accessibilityLiveRegion="polite">
            {t.text}
          </Text>
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = createStyles(() => ({
  wrap: { alignItems: 'center', paddingHorizontal: gutter },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    maxWidth: SHEET_MAX,
    minHeight: 52,
    paddingHorizontal: space[4],
    paddingVertical: space[3],
    borderRadius: radius.lg,
    backgroundColor: colors.inverse,
    borderWidth: 1,
    borderColor: colors.borderOnDark,
  },
  text: { flexShrink: 1 },
}));
