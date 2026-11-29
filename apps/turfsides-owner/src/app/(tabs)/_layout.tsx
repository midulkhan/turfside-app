import { Tabs } from 'expo-router';
import { Ellipsis, House, List, ScanLine, WalletCards } from 'lucide-react-native';
import type { ComponentProps } from 'react';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useInbox } from '@/api/queries';
import { T } from '@/ui/kit';
import { useTheme } from '@/ui/theme';

const TABS = [
  { name: 'index', label: 'Home', Icon: House },
  { name: 'bookings', label: 'Bookings', Icon: List },
  { name: 'scan', label: 'Scan ticket', Icon: ScanLine },
  { name: 'earnings', label: 'Earnings', Icon: WalletCards },
  { name: 'more', label: 'More', Icon: Ellipsis },
] as const;

/** Exactly what Expo Router passes a custom tab bar (state, emitter, navigateToTab, …). */
type BarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0];

/** The design's tab bar: four tabs and a raised lime Scan button in the middle. */
function TabBar({ state, emitter, navigateToTab }: BarProps) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const unreadBookings = (useInbox().data?.items ?? []).filter((n) => n.unread && n.kind === 'booking').length;

  return (
    <View
      accessibilityRole="tablist"
      style={{
        flexDirection: 'row',
        justifyContent: 'space-around',
        alignItems: 'flex-start',
        paddingTop: 8,
        paddingBottom: Math.max(insets.bottom, 10),
        backgroundColor: c.card,
        borderTopWidth: 1,
        borderTopColor: c.line,
      }}
    >
      {state.routes.map((route, i) => {
        const tab = TABS.find((t) => t.name === route.name);
        if (!tab) return null;
        const focused = state.index === i;
        const onPress = () => {
          const e = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
          if (!focused && !e.defaultPrevented) navigateToTab(route.key);
        };
        if (tab.name === 'scan') {
          return (
            <Pressable key={route.key} accessibilityRole="tab" accessibilityLabel="Scan ticket" accessibilityState={{ selected: focused }} onPress={onPress} style={{ width: 64, alignItems: 'center', marginTop: -24 }}>
              <View
                style={{
                  width: 58,
                  height: 58,
                  borderRadius: 20,
                  backgroundColor: c.lime,
                  alignItems: 'center',
                  justifyContent: 'center',
                  shadowColor: '#12171a',
                  shadowOpacity: 0.18,
                  shadowRadius: 12,
                  shadowOffset: { width: 0, height: 6 },
                  elevation: 6,
                }}
              >
                <tab.Icon size={26} color={c.onLime} strokeWidth={2.2} />
              </View>
            </Pressable>
          );
        }
        const color = focused ? c.text : c.dim;
        return (
          <Pressable
            key={route.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: focused }}
            accessibilityLabel={tab.name === 'bookings' && unreadBookings ? `Bookings, ${unreadBookings} new` : tab.label}
            onPress={onPress}
            style={{ width: 64, minHeight: 48, alignItems: 'center', gap: 3 }}
          >
            <View>
              <tab.Icon size={22} color={color} strokeWidth={2} />
              {tab.name === 'bookings' && unreadBookings > 0 ? (
                <View style={{ position: 'absolute', top: -4, right: -10, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, backgroundColor: c.orangeDot, alignItems: 'center', justifyContent: 'center' }}>
                  <T size={10} weight="bold" color="#ffffff">
                    {unreadBookings > 9 ? '9+' : String(unreadBookings)}
                  </T>
                </View>
              ) : null}
            </View>
            <T size={11} weight={focused ? 'semibold' : 'medium'} color={color}>
              {tab.label}
            </T>
          </Pressable>
        );
      })}
    </View>
  );
}

export default function TabsLayout() {
  const { c } = useTheme();
  return (
    <Tabs tabBar={(p) => <TabBar {...p} />} screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: c.bg } }}>
      {TABS.map((t) => (
        <Tabs.Screen key={t.name} name={t.name} options={{ title: t.label }} />
      ))}
    </Tabs>
  );
}
