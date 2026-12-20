import type { ReactNode } from 'react';
import { useWindowDimensions, View } from 'react-native';

import { useTheme } from '@/ui/theme';

/** From this window width the app uses its tablet layout (every iPad full screen; never a phone held upright). */
const WIDE = 700;
/** Widest a page gets: the tabs and the slot pickers, then everything else (forms, lists, reading). */
const ROOMY = 880;
const NARROW = 680;
/** The tab bar, the + included. */
const BAR = 640;

/** Pages with a grid of sessions. */
const ROOMY_PAGES = new Set(['today', 'walkin']);

export function useWide() {
  return useWindowDimensions().width >= WIDE;
}

/** Session tickets across: 2 on a phone, 3 or 4 on a tablet. `basis` lets exactly that many fit, gaps included. */
export function useTicketGrid(): { cols: number; basis: `${number}%` } {
  const { width } = useWindowDimensions();
  if (width < WIDE) return { cols: 2, basis: '40%' };
  return width < ROOMY ? { cols: 3, basis: '28%' } : { cols: 4, basis: '21%' };
}

/** The tab bar's width, and how far its right end is from the window's (the + is drawn on top of it there). */
export function useBar() {
  const { width } = useWindowDimensions();
  return { maxWidth: BAR, edge: Math.max(0, (width - BAR) / 2) };
}

/**
 * Around every screen (the navigators' screenLayout): on a tablet the page sits in the middle at a
 * readable width instead of stretching. The same views on a phone, so turning or resizing the window
 * never restarts a page.
 */
function Page({ max, children }: { max: number | undefined; children: ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={{ flex: 1, width: '100%', maxWidth: max, alignSelf: 'center' }}>{children}</View>
    </View>
  );
}

/** Sign-in and sign-up lay themselves out; the tabs do it per tab. */
const OWN_LAYOUT = new Set(['(tabs)', 'sign-in', 'sign-up']);
type LayoutProps = { route: { name: string }; children: ReactNode };
export const stackPage = ({ route, children }: LayoutProps) => (
  <Page max={OWN_LAYOUT.has(route.name) ? undefined : ROOMY_PAGES.has(route.name) ? ROOMY : NARROW}>{children}</Page>
);
export const tabPage = ({ children }: LayoutProps) => <Page max={ROOMY}>{children}</Page>;
