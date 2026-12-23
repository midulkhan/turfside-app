import { Tabs } from 'expo-router';
import { ChartColumn, Contact, House, List, ScanLine, WalletCards } from 'lucide-react-native';
import type { ComponentProps } from 'react';
import { Pressable, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useCanManage, useInbox, useIsStaff } from '@/api/queries';
import { T } from '@/ui/kit';
import { useTheme } from '@/ui/theme';
import { MoreIcon } from '@/ui/more-icon';
import { tabPage, useBar, useSide, useWide } from '@/ui/page';
import { QuickActions } from '@/ui/quick-actions';

const TABS = [
  { name: 'index', label: 'Home', Icon: House },
  { name: 'bookings', label: 'Bookings', Icon: List },
  { name: 'scan', label: 'Scan ticket', Icon: ScanLine },
  { name: 'earnings', label: 'Earnings', Icon: WalletCards },
  // On a tablet; on a phone both open from More.
  { name: 'people', label: 'Customers', Icon: Contact },
  { name: 'stats', label: 'Reports', Icon: ChartColumn },
  { name: 'more', label: 'More', Icon: MoreIcon },
] as const;

/** Exactly what Expo Router passes a custom tab bar (state, emitter, navigateToTab, …). */
type BarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0];

/**
 * The tab bar: a floating dark capsule with the four tabs (the current one shows a lime pill with
 * its name) and a round lime button beside it: the owner's + (drawn by QuickActions, with Scan
 * inside it), or Scan for staff.
 */
function TabBar({ state, emitter, navigateToTab }: BarProps) {
  const { c, dark } = useTheme();
  const insets = useSafeAreaInsets();
  const unreadBookings = (useInbox().data?.items ?? []).filter((n) => n.unread && n.kind === 'booking').length;
  const staff = useIsStaff(); // staff don't see money: no Earnings tab
  const owner = useCanManage(); // the + button, where other staff have Scan
  const wide = useWide(); // room for every tab's name
  const bar = useBar();
  const tiny = useWindowDimensions().width < 350; // no room for a name: icons only
  const side = useSide();
  const press = (key: string, focused: boolean) => {
    const e = emitter.emit({ type: 'tabPress', target: key, canPreventDefault: true });
    if (!focused && !e.defaultPrevented) navigateToTab(key);
  };
  const scanRoute = state.routes.find((r) => r.name === 'scan');
  const scanFocused = !!scanRoute && state.routes[state.index]?.key === scanRoute.key;
  const shadow = { shadowColor: '#000000', shadowOpacity: dark ? 0.4 : 0.16, shadowRadius: 16, shadowOffset: { width: 0, height: 6 }, elevation: 8 };

  if (side) return null; // the menu is at the left (SideMenu)
  const extra = (name: string) => name === 'people' || name === 'stats';
  const now = state.routes[state.index]?.name ?? '';
  return (
    <View
      accessibilityRole="tablist"
      style={{ paddingTop: 8, paddingBottom: Math.max(insets.bottom - 6, 12), backgroundColor: c.bg }}
    >
      <View style={{ width: '100%', maxWidth: bar.maxWidth, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16 }}>
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: 60, borderRadius: 30, paddingHorizontal: 6, backgroundColor: dark ? '#1f272a' : c.hero, ...shadow }}>
          {state.routes.map((route, i) => {
            const tab = TABS.find((t) => t.name === route.name);
            if (!tab || tab.name === 'scan' || (staff && (tab.name === 'earnings' || extra(tab.name))) || (!bar.six && extra(tab.name))) return null;
            // A window made narrow on Customers or Reports: they're under More there.
            const focused = state.index === i || (tab.name === 'more' && !bar.six && extra(now));
            const badge = tab.name === 'bookings' && unreadBookings > 0;
            return (
              <Pressable
                key={route.key}
                accessibilityRole="tab"
                accessibilityState={{ selected: focused }}
                accessibilityLabel={badge ? `${tab.label}, ${unreadBookings} new` : tab.label}
                onPress={() => press(route.key, state.index === i)}
                style={({ pressed }) => ({
                  height: 48,
                  minWidth: 48,
                  borderRadius: 24,
                  paddingHorizontal: focused || (wide && !bar.six) ? 14 : 10,
                  flexShrink: 1,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  backgroundColor: focused ? c.lime : 'transparent',
                  opacity: pressed ? 0.75 : 1,
                })}
              >
                <View>
                  {tab.name === 'more' ? (
                    <MoreIcon size={21} color={focused ? c.onLime : '#aab3b7'} strokeWidth={focused ? 2.3 : 2} focused={focused} />
                  ) : (
                    <tab.Icon size={21} color={focused ? c.onLime : '#aab3b7'} strokeWidth={focused ? 2.3 : 2} />
                  )}
                  {badge ? (
                    <View style={{ position: 'absolute', top: -5, right: -9, minWidth: 17, height: 17, borderRadius: 9, paddingHorizontal: 4, backgroundColor: c.orangeDot, borderWidth: 2, borderColor: focused ? c.lime : c.hero, alignItems: 'center', justifyContent: 'center' }}>
                      <T size={9} weight="bold" color="#ffffff">
                        {unreadBookings > 9 ? '9+' : String(unreadBookings)}
                      </T>
                    </View>
                  ) : null}
                </View>
                {(focused && !tiny) || wide ? (
                  <T size={13} weight="semibold" color={focused ? c.onLime : '#aab3b7'} numberOfLines={1} style={{ flexShrink: 1 }}>
                    {tab.label}
                  </T>
                ) : null}
              </Pressable>
            );
          })}
        </View>
        {owner ? (
          // The + goes here (QuickActions draws it on top so its menu can cover the screen).
          <View style={{ width: 60, height: 60 }} />
        ) : scanRoute ? (
          <Pressable
            accessibilityRole="tab"
            accessibilityLabel="Scan ticket"
            accessibilityState={{ selected: scanFocused }}
            onPress={() => press(scanRoute.key, scanFocused)}
            style={({ pressed }) => ({
              width: 60,
              height: 60,
              borderRadius: 30,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: c.lime,
              borderWidth: scanFocused ? 3 : 0,
              borderColor: c.hero,
              opacity: pressed ? 0.85 : 1,
              ...shadow,
            })}
          >
            <ScanLine size={25} color={c.onLime} strokeWidth={2.3} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

export default function TabsLayout() {
  const { c } = useTheme();
  return (
    <View style={{ flex: 1 }}>
      <Tabs screenLayout={tabPage} tabBar={(p) => <TabBar {...p} />} screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: c.bg } }}>
        {TABS.map((t) => (
          <Tabs.Screen key={t.name} name={t.name} options={{ title: t.label }} />
        ))}
      </Tabs>
      {/* The owner's + in the bar's lime circle: Scan ticket, Walk-in, Close time, New offer. */}
      <QuickActions />
    </View>
  );
}
