import { Children, createContext, useContext, type ReactNode } from 'react';
import { useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';

import { PageGuard } from '@/ui/page-guard';
import { useTheme } from '@/ui/theme';

/** From this width the app uses its tablet layout (every iPad full screen; never a phone held upright). */
const WIDE = 700;
/** From this width, and wider than tall (an iPad held sideways, a Mac), the menu is down the left side. */
const SIDE = 1000;
/** The side menu's width. */
export const SIDE_WIDTH = 236;
/** Enough for six names in the tab bar. */
const SIX_TABS = 740;
/** Widest a page gets: the tabs and the slot pickers, then everything else (forms, lists, reading). */
const ROOMY = 880;
const NARROW = 680;

/** Pages with a grid of sessions. */
const ROOMY_PAGES = new Set(['today', 'walkin']);

/** Pages (not tabs) with their own place in the side menu: one step from anywhere, so no back button there. */
const SIDE_PAGES = new Set(['turfs', 'closures', 'addons', 'reviews', 'promos', 'tournaments', 'staff', 'settings']);

/** The menu is down the left side instead of a bar at the bottom. */
export function useSide() {
  const { width, height } = useWindowDimensions();
  return width >= SIDE && width > height;
}

/** The room a page has: the window, less the side menu. */
function usePageWidth() {
  const { width } = useWindowDimensions();
  return width - (useSide() ? SIDE_WIDTH : 0);
}

export function useWide() {
  return usePageWidth() >= WIDE;
}

/** Session tickets across: 2 on a phone (1 when it's very narrow, or times get cut off), 3 or 4 on a tablet. */
export function useTicketGrid(): number {
  const width = usePageWidth();
  if (width < 350) return 1;
  if (width < WIDE) return 2;
  return width < ROOMY ? 3 : 4;
}

/**
 * Equal columns, row by row; a short last row keeps the same size. Not a wrapping row of percent
 * widths: iOS keeps those at their old size when an iPad is turned.
 */
export function Rows({ cols, gap, style, children }: { cols: number; gap: number; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const items = Children.toArray(children);
  return (
    <View style={[{ gap }, style]}>
      {Array.from({ length: Math.ceil(items.length / cols) }, (_, r) => (
        <View key={r} style={{ flexDirection: 'row', gap }}>
          {Array.from({ length: cols }, (_, k) => (
            <View key={k} style={{ flex: 1 }}>
              {items[r * cols + k]}
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

/** The tab bar: how many tabs fit (Customers and Reports join on a tablet), its width, and how far its right end is from the window's (the + is drawn on top of it there). */
export function useBar() {
  const { width } = useWindowDimensions();
  const six = width >= SIX_TABS;
  const maxWidth = six ? 760 : 640;
  return { six, maxWidth, edge: Math.max(0, (width - maxWidth) / 2) };
}

const PageName = createContext('');
/** The screen's route name in its navigator (`reviews`, `turf/[id]`, …). */
export const usePageName = () => useContext(PageName);
/** This screen is a top-level entry of the side menu that's showing: it needs no back button. */
export function useTopOfMenu() {
  const name = usePageName();
  return useSide() && SIDE_PAGES.has(name);
}

/**
 * Around every screen (the navigators' screenLayout): on a tablet the page sits in the middle at a
 * readable width instead of stretching. The same views on a phone, so turning or resizing the window
 * never restarts a page.
 */
function Page({ name, max, children }: { name: string; max: number | undefined; children: ReactNode }) {
  const { c } = useTheme();
  // Beside the side menu its pages are as wide as the tabs, so nothing jumps between them.
  const beside = useSide() && SIDE_PAGES.has(name);
  return (
    <PageName.Provider value={name}>
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        <View style={{ flex: 1, width: '100%', maxWidth: beside ? ROOMY : max, alignSelf: 'center' }}>{children}</View>
      </View>
    </PageName.Provider>
  );
}

/** Sign-in and sign-up lay themselves out; the tabs do it per tab. */
const OWN_LAYOUT = new Set(['(tabs)', 'sign-in', 'sign-up']);
type LayoutProps = { route: { name: string }; children: ReactNode };
export const stackPage = ({ route, children }: LayoutProps) => (
  <Page name={route.name} max={OWN_LAYOUT.has(route.name) ? undefined : ROOMY_PAGES.has(route.name) ? ROOMY : NARROW}>
    <PageGuard leave={!OWN_LAYOUT.has(route.name)}>{children}</PageGuard>
  </Page>
);
export const tabPage = ({ route, children }: LayoutProps) => (
  <Page name={route.name} max={ROOMY}>
    <PageGuard leave={route.name !== 'index'}>{children}</PageGuard>
  </Page>
);
