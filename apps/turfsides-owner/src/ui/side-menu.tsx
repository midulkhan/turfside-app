import { router, useNavigationContainerRef, useSegments, type Href } from 'expo-router';
import {
  CalendarX,
  ChartColumn,
  CircleHelp,
  Contact,
  House,
  List,
  MapPin,
  ScanLine,
  Settings,
  ShoppingBag,
  Star,
  TicketPercent,
  Trophy,
  UserPlus,
  Users,
  WalletCards,
  type LucideIcon,
} from 'lucide-react-native';
import { Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useInbox, useIsStaff, useRole } from '@/api/queries';
import { useSession } from '@/api/session';
import { initials } from '@/lib/format';
import { openSupport } from '@/lib/support';
import { Avatar, T } from '@/ui/kit';
import { SIDE_WIDTH } from '@/ui/page';
import { TurfPicker } from '@/ui/parts';
import { homeDayParams } from '@/ui/quick-actions';
import { useTheme } from '@/ui/theme';

/** `tab`: one of the tabs; `page`: a screen over them. `who`: hidden from limited staff, or from everyone but the owner. */
type Item = { label: string; Icon: LucideIcon; tab?: string; page?: string; who?: 'manage' | 'owner' };
const GROUPS: { title?: string; items: Item[] }[] = [
  {
    items: [
      { label: 'Home', Icon: House, tab: 'index' },
      { label: 'Bookings', Icon: List, tab: 'bookings' },
      { label: 'Earnings', Icon: WalletCards, tab: 'earnings', who: 'manage' },
      { label: 'Scan ticket', Icon: ScanLine, tab: 'scan' },
    ],
  },
  {
    title: 'Customers',
    items: [
      { label: 'Customers', Icon: Contact, tab: 'people', who: 'manage' },
      { label: 'Reviews', Icon: Star, page: 'reviews' },
      { label: 'Discounts', Icon: TicketPercent, page: 'promos', who: 'manage' },
      { label: 'Tournaments', Icon: Trophy, page: 'tournaments', who: 'manage' },
    ],
  },
  {
    title: 'Your turf',
    items: [
      { label: 'Turfs & prices', Icon: MapPin, page: 'turfs', who: 'manage' },
      { label: 'Closures', Icon: CalendarX, page: 'closures', who: 'manage' },
      { label: 'Extras', Icon: ShoppingBag, page: 'addons', who: 'manage' },
    ],
  },
  {
    title: 'Business',
    items: [
      { label: 'Reports', Icon: ChartColumn, tab: 'stats', who: 'manage' },
      { label: 'Staff', Icon: Users, page: 'staff', who: 'owner' },
    ],
  },
  { title: 'App', items: [{ label: 'Settings', Icon: Settings, page: 'settings' }] },
];

/** Screens further in, and the entry they belong to. */
const UNDER: Record<string, string> = {
  today: 'index',
  booking: 'bookings',
  'walkin-edit': 'bookings',
  payouts: 'earnings',
  'payout-account': 'earnings',
  customer: 'people',
  customers: 'people',
  reports: 'stats',
  turf: 'turfs',
  tournament: 'tournaments',
  'close-time': 'closures',
  profile: 'more',
  legal: 'more',
};
/** Where the turf can be changed: lists and tabs. Not inside a form, whose picked times belong to one turf. */
const ONE_TURF = new Set(['scan', 'more', 'reviews', 'closures', 'tournaments', 'promos', 'addons', 'settings', 'staff', 'turfs']);
const ALL_TURFS = new Set(['index', 'bookings', 'earnings', 'people', 'stats']);

type NavRoute = { key?: string; name: string; state?: NavState };
type NavState = { key?: string; routes: NavRoute[] };

/**
 * The menu down the left side on an iPad held sideways and on a Mac: everything the More page has
 * on a phone, one tap away, with Walk-in booking on top and the account at the bottom.
 */
export function SideMenu() {
  const { c, dark } = useTheme();
  const insets = useSafeAreaInsets();
  const nav = useNavigationContainerRef();
  const segments = useSegments() as string[];
  const { user } = useSession();
  const role = useRole().data;
  const staff = useIsStaff();
  const unread = (useInbox().data?.items ?? []).filter((n) => n.unread && n.kind === 'booking').length;

  const inTabs = segments[0] === '(tabs)';
  const here = (inTabs ? segments[1] : segments[0]) ?? 'index';
  const current = UNDER[here] ?? here;

  const open = ({ tab, page }: Pick<Item, 'tab' | 'page'>) => {
    if (here === (tab ?? page)) return;
    if (tab) {
      const href = (tab === 'index' ? '/' : `/${tab}`) as Href;
      return inTabs ? router.navigate(href) : router.dismissTo(href);
    }
    // One step over the tabs whatever was open, so pages never pile up. A single action, so a form
    // with work in it can still ask before it closes.
    const stack = stackOf(nav.getRootState() as NavState | undefined);
    if (!stack) return router.push(`/${page}` as Href);
    const tabs = stack.routes.find((r) => r.name === '(tabs)') ?? { name: '(tabs)' };
    const next = stack.routes.find((r) => r.name === page) ?? { name: page! };
    nav.dispatch({ type: 'RESET', target: stack.key, payload: { ...stack, index: 1, routes: [tabs, next] } });
  };

  const row = (label: string, Icon: LucideIcon, on: boolean, onPress: () => void, badge = 0) => (
    <Pressable
      key={label}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      accessibilityLabel={badge ? `${label}, ${badge} new` : label}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 40,
        borderRadius: 12,
        paddingHorizontal: 12,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 11,
        backgroundColor: on ? c.lime : pressed ? c.chip : 'transparent',
      })}>
      <Icon size={18} color={on ? c.onLime : c.dim} strokeWidth={on ? 2.3 : 2} />
      <T size={14} weight={on ? 'semibold' : 'medium'} color={on ? c.onLime : c.text} numberOfLines={1} style={{ flex: 1 }}>
        {label}
      </T>
      {badge ? (
        <View style={{ minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 5, backgroundColor: c.orangeDot, alignItems: 'center', justifyContent: 'center' }}>
          <T size={11} weight="bold" color="#ffffff">
            {badge > 9 ? '9+' : String(badge)}
          </T>
        </View>
      ) : null}
    </Pressable>
  );

  const canSwitch = ALL_TURFS.has(here) || ONE_TURF.has(here);
  return (
    <View style={{ width: SIDE_WIDTH, paddingTop: insets.top + 10, backgroundColor: dark ? '#12181a' : c.card, borderRightWidth: 1, borderRightColor: c.line }}>
      <View style={{ paddingHorizontal: 12, gap: 10, paddingBottom: 8 }}>
        <View pointerEvents={canSwitch ? 'auto' : 'none'} style={{ flexDirection: 'row', opacity: canSwitch ? 1 : 0.5 }}>
          <TurfPicker pill allowAll={ALL_TURFS.has(here)} />
        </View>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            if (here !== 'walkin') router.push({ pathname: '/walkin', params: inTabs && here === 'index' ? homeDayParams() : {} });
          }}
          style={({ pressed }) => ({ height: 46, borderRadius: 14, backgroundColor: c.lime, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, opacity: pressed ? 0.85 : 1 })}>
          <UserPlus size={18} color={c.onLime} strokeWidth={2.3} />
          <T size={14} weight="semibold" color={c.onLime}>
            Walk-in booking
          </T>
        </Pressable>
      </View>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 12, gap: 8 }} showsVerticalScrollIndicator={false}>
        {GROUPS.map((g, i) => {
          const items = g.items.filter((x) => !x.who || (x.who === 'owner' ? role?.role === 'owner' : !staff));
          if (!items.length) return null;
          return (
            <View key={g.title ?? i} style={i ? { borderTopWidth: 1, borderTopColor: c.line, paddingTop: 8 } : undefined}>
              {g.title ? (
                <T size={12} color={c.dim} style={{ paddingHorizontal: 12, paddingBottom: 4 }}>
                  {g.title}
                </T>
              ) : null}
              {items.map((x) => row(x.label, x.Icon, current === (x.tab ?? x.page), () => open(x), x.tab === 'bookings' ? unread : 0))}
              {g.title === 'App' ? row('Help & support', CircleHelp, false, () => void openSupport()) : null}
            </View>
          );
        })}
      </ScrollView>
      {/* Name, Accepting bookings, terms and Sign out. */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Your account"
        accessibilityState={{ selected: current === 'more' }}
        onPress={() => open({ tab: 'more' })}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingTop: 10, paddingBottom: Math.max(insets.bottom, 10), borderTopWidth: 1, borderTopColor: c.line, backgroundColor: current === 'more' || pressed ? c.chip : 'transparent' })}>
        <Avatar text={initials(user?.name ?? '')} uri={user?.avatarUrl} size={34} tone="lime" />
        <View style={{ flex: 1 }}>
          <T size={14} weight="semibold" numberOfLines={1}>
            {user?.name}
          </T>
          <T size={12} color={c.dim}>
            Your account
          </T>
        </View>
      </Pressable>
    </View>
  );
}

/** The navigator that holds the tabs and the pages over them (Expo Router wraps it in one of its own). */
function stackOf(state: NavState | undefined): NavState | undefined {
  for (let s = state; s; s = s.routes[0]?.state) if (s.routes.some((r) => r.name !== '__root')) return s;
  return undefined;
}
