import * as Haptics from 'expo-haptics';
import { router, useSegments } from 'expo-router';
import { BadgePercent, Lock, Plus, ScanLine, UserPlus, type LucideIcon } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { BackHandler, Pressable, View } from 'react-native';
import Animated, { FadeIn, FadeInDown, FadeOut, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useCanManage } from '@/api/queries';
import { T } from '@/ui/kit';
import { useBar, useSide } from '@/ui/page';
import { useTheme } from '@/ui/theme';

/**
 * The day Home is showing, so Walk-in and Close time from the + open on that day (like the
 * buttons they replace). Set by Home's day sheet while it's on screen; null = today.
 */
let homeDay: string | null = null;
export const setQuickDay = (day: string | null) => {
  homeDay = day;
};
/** For opening Walk-in from the side menu on Home. */
export const homeDayParams = () => (homeDay ? { day: homeDay } : {});

type Action = { key: string; label: string; Icon: LucideIcon; go: (day: string | null) => void };

/** Top to bottom; the most used sits nearest the thumb (the + is below the last one). */
const ACTIONS: Action[] = [
  { key: 'offer', label: 'New offer', Icon: BadgePercent, go: () => router.push({ pathname: '/promos', params: { new: 'offer' } }) },
  { key: 'close', label: 'Close time', Icon: Lock, go: (day) => router.push({ pathname: '/close-time', params: day ? { day } : {} }) },
  { key: 'walkin', label: 'Walk-in booking', Icon: UserPlus, go: (day) => router.push({ pathname: '/walkin', params: day ? { day } : {} }) },
  { key: 'scan', label: 'Scan ticket', Icon: ScanLine, go: () => router.navigate('/scan') },
];

/**
 * The owner's + in the tab bar, where staff have Scan ((tabs)/_layout keeps the slot empty and
 * this draws the button there, on top of everything). Tapping it dims the screen and opens the
 * everyday actions above it, Scan ticket nearest the thumb. Staff don't get it: their one-tap
 * Scan stays, with Walk-in on Home.
 */
export function QuickActions() {
  const { c, dark } = useTheme();
  const insets = useSafeAreaInsets();
  const bar = useBar();
  const segments = useSegments() as string[];
  // Owners and staff with full access; while the role loads the bar shows Scan (safe for both).
  const owner = useCanManage();
  // Open on this screen only: any navigation (a tab, a page, a notification) leaves it closed.
  const [openAt, setOpenAt] = useState<string | null>(null);
  const turn = useSharedValue(0);

  const tab = segments[0] === '(tabs)' ? (segments[1] ?? 'index') : null;
  const side = useSide(); // its actions are in the menu at the left
  const shown = !!tab && owner && !side;
  const here = segments.join('/');
  const open = shown && openAt === here;
  const setOpen = (on: boolean) => setOpenAt(on ? here : null);

  useEffect(() => {
    turn.set(withTiming(open ? 1 : 0, { duration: 180 }));
  }, [open, turn]);
  // Android back closes it first.
  useEffect(() => {
    if (!open) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setOpenAt(null);
      return true;
    });
    return () => sub.remove();
  }, [open]);

  const icon = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.get() * 45}deg` }] }));
  if (!shown) return null;

  // The bar's right circle ((tabs)/_layout): 16 from the bar's edge, its bottom padding below it.
  const barBottom = Math.max(insets.bottom - 6, 12);
  const shadow = { shadowColor: '#000000', shadowOpacity: dark ? 0.45 : 0.18, shadowRadius: 14, shadowOffset: { width: 0, height: 6 }, elevation: 8 };
  const toggle = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setOpen(!open);
  };
  const run = (a: Action) => {
    setOpen(false);
    a.go(tab === 'index' ? homeDay : null);
  };

  return (
    <>
      {open ? (
        <Animated.View entering={FadeIn.duration(150)} exiting={FadeOut.duration(120)} style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Close quick actions" onPress={() => setOpen(false)} style={{ flex: 1, backgroundColor: dark ? 'rgba(0,0,0,0.62)' : 'rgba(10,14,16,0.45)' }} />
        </Animated.View>
      ) : null}

      <View pointerEvents="box-none" style={{ position: 'absolute', right: bar.edge + 16, bottom: barBottom, alignItems: 'flex-end', gap: 12 }}>
        {open
          ? ACTIONS.map((a, i) => (
              <Animated.View key={a.key} entering={FadeInDown.duration(160).delay((ACTIONS.length - 1 - i) * 35)} exiting={FadeOut.duration(100)}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={a.label}
                  onPress={() => run(a)}
                  style={({ pressed }) => ({ flexDirection: 'row-reverse', alignItems: 'center', gap: 10, marginRight: 6, opacity: pressed ? 0.8 : 1 })}>
                  <View style={{ width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: c.card, borderWidth: 1, borderColor: c.line, ...shadow }}>
                    <a.Icon size={21} color={c.text} strokeWidth={2.1} />
                  </View>
                  <View style={{ paddingHorizontal: 14, height: 36, borderRadius: 18, justifyContent: 'center', backgroundColor: c.card, borderWidth: 1, borderColor: c.line, ...shadow }}>
                    <T size={14} weight="semibold">
                      {a.label}
                    </T>
                  </View>
                </Pressable>
              </Animated.View>
            ))
          : null}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={open ? 'Close quick actions' : 'Quick actions'}
          accessibilityHint={open ? undefined : 'Scan ticket, walk-in booking, close time and new offer'}
          accessibilityState={{ expanded: open }}
          onPress={toggle}
          style={({ pressed }) => ({
            width: 60,
            height: 60,
            borderRadius: 30,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: c.lime,
            opacity: pressed ? 0.85 : 1,
            ...shadow,
          })}>
          <Animated.View style={icon}>
            <Plus size={27} color={c.onLime} strokeWidth={2.4} />
          </Animated.View>
        </Pressable>
      </View>
    </>
  );
}
