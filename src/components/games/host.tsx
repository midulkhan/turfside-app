import type { ReactNode, Ref } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewInstance } from 'react-native';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import { useAuthGate } from '@/features/session/auth-gate';
import { useSession } from '@/features/session/session';
import { haptic } from '@/lib/haptics';
import { createStyles } from '@/theme/styles';
import { colors, gutter, radius, space } from '@/theme/tokens';

export type HostWay = 'open' | 'booked';

/** Host a game: without a booking (first), or from a slot you booked. */
export function HostSwitch({ value, onChange }: { value: HostWay; onChange: (w: HostWay) => void }) {
  return (
    <View style={styles.switch} accessibilityRole="radiogroup" accessibilityLabel="How you host">
      {(
        [
          { key: 'open', title: 'Without a booking', sub: 'Open a challenge request' },
          { key: 'booked', title: 'From a slot I booked', sub: 'Find players or an opponent' },
        ] as const
      ).map((w) => {
        const on = w.key === value;
        return (
          <Pressable
            key={w.key}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            onPress={() => {
              if (on) return;
              haptic.select();
              onChange(w.key);
            }}
            style={[styles.way, on && styles.wayOn]}>
            <Text variant="labelStrong" color={on ? colors.textOnDark : colors.text}>
              {w.title}
            </Text>
            <Text variant="caption" color={on ? colors.textOnDarkMuted : colors.textMuted}>
              {w.sub}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Hosting and My games are for signed-in players: guests see what it is and sign in here; it then loads in place. */
export function GamesGate({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  const { user } = useSession();
  const { requireAuth, startAuth } = useAuthGate();
  if (user) return <>{children}</>;
  return (
    <Card style={styles.gate}>
      <Text variant="h2">{title}</Text>
      <Text variant="body" color={colors.textMuted}>
        {text}
      </Text>
      <View style={styles.gateRow}>
        <Button label="Sign in" onPress={() => requireAuth(title, () => {})} />
        <Button label="Create an account" variant="outline" onPress={() => startAuth('/sign-up')} />
      </View>
      <Text variant="caption" color={colors.textMuted}>
        Games are free for TurfSides members.
      </Text>
    </Card>
  );
}

/** A page of cards with form fields in it: the field being typed in stays above the keyboard. */
export function FormScroll({
  children,
  bottom,
  onScroll,
  innerRef,
  refreshControl,
}: {
  children: ReactNode;
  bottom: number;
  onScroll?: (e: NativeSyntheticEvent<NativeScrollEvent>) => void;
  innerRef?: Ref<ScrollViewInstance>;
  refreshControl?: React.ComponentProps<typeof ScrollView>['refreshControl'];
}) {
  return (
    // iOS moves the content itself (automaticallyAdjustKeyboardInsets); Android needs the padding.
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'android' ? 'padding' : undefined}>
      <ScrollView
        ref={innerRef}
        onScroll={onScroll}
        scrollEventThrottle={16}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        automaticallyAdjustKeyboardInsets
        refreshControl={refreshControl}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.content, { paddingBottom: bottom }]}>
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = createStyles(() => ({
  flex: { flex: 1 },
  content: { paddingHorizontal: gutter, paddingTop: space[4], gap: space[4] },
  switch: { flexDirection: 'row', gap: space[2] },
  way: {
    flex: 1,
    gap: 2,
    padding: space[3],
    paddingHorizontal: space[4],
    minHeight: 64,
    justifyContent: 'center',
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  wayOn: { backgroundColor: colors.inverse, borderColor: colors.inverse },
  gate: { gap: space[3], padding: space[5] },
  gateRow: { gap: space[2], marginTop: space[2] },
}));
