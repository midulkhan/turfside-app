import { createContext, use, useMemo, type ReactNode } from 'react';
import { useWindowDimensions, View, type ModalProps } from 'react-native';

import { Stripes } from '@/components/ui/stripes';
import { colors } from '@/theme/tokens';

/**
 * Tablets and Macs: pages sit in the middle at a readable width instead of stretching.
 * On a phone nothing here changes anything (every limit is wider than a phone).
 */

/** Widest a page gets: pages that show turfs side by side, then everything else. */
const ROOMY = 880;
const NARROW = 680;
/** The sign-in code page. */
const FORM = 520;
/** From this page width, turfs go two across. */
const TWO_ACROSS = 700;
/** Widest a bottom sheet, the tab bar or a full-screen page's controls get. */
export const SHEET_MAX = 560;

const ROOMY_PAGES = new Set(['explore', 'bookings', 'games', 'saved', 'profile', 'search']);
/** These fill the window (a photo, a map) or only pass through; they place their own content. */
const FULL_PAGES = new Set(['index', 'onboarding', '(auth)', '(tabs)', 'sign-in', 'sign-up', 'pick-location', 'venue/[id]', 't/[code]', 'payment-return']);

/** iPad: pop-ups open whichever way it is held (React Native's default is upright only). Phones stay upright. */
export const ANY_WAY_UP: ModalProps['supportedOrientations'] = ['portrait', 'portrait-upside-down', 'landscape-left', 'landscape-right'];

const PageMax = createContext(Infinity);

/** The width of the page this is on (the window, up to the page's limit). */
export function usePageWidth() {
  const { width } = useWindowDimensions();
  return Math.min(width, use(PageMax));
}

/** Empty space on each side of the page (0 on a phone). */
export function usePageSide() {
  const { width } = useWindowDimensions();
  return Math.max(0, (width - use(PageMax)) / 2);
}

/** How far something at most `max` wide sits from the window's edges when centred. */
export function useCentred(max: number, min = 0) {
  const { width } = useWindowDimensions();
  return Math.max(min, (width - max) / 2);
}

/** Full-width pages: the side padding that keeps their content as wide as an ordinary page. */
export const usePageInset = (min: number) => useCentred(NARROW - min * 2, min);

/** Turfs across: 1 on a phone, 2 on a tablet. */
export const useTurfsAcross = () => (usePageWidth() >= TWO_ACROSS ? 2 : 1);

/** A list in rows of `across`. */
export function inRows<T>(items: T[], across: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / across) }, (_, i) => items.slice(i * across, (i + 1) * across));
}

/** Equal columns; a short last row keeps the same size. */
export function Columns<T extends { id: string }>({ items, across, gap, render }: { items: T[]; across: number; gap: number; render: (item: T) => ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', gap }}>
      {Array.from({ length: across }, (_, i) => (
        <View key={items[i]?.id ?? i} style={{ flex: 1 }}>
          {items[i] ? render(items[i]) : null}
        </View>
      ))}
    </View>
  );
}

/** Around every screen (see `themedScreen`). The same views at every size, so turning a tablet never restarts a page. */
export function Page({ name, children }: { name: string; children: ReactNode }) {
  const max = FULL_PAGES.has(name) ? Infinity : ROOMY_PAGES.has(name) ? ROOMY : name === 'verify' ? FORM : NARROW;
  const style = useMemo(() => ({ flex: 1, width: '100%' as const, maxWidth: max === Infinity ? undefined : max, alignSelf: 'center' as const }), [max]);
  return (
    <PageMax value={max}>
      {/* The page colour on both sides too, in the current theme (screens re-mount on a switch). */}
      <View style={{ flex: 1, backgroundColor: name === 'verify' ? colors.deep : colors.bg }}>
        {/* Full-window pages (photo, map, sign-in) draw their own background. */}
        {FULL_PAGES.has(name) || name === 'verify' ? null : <Stripes />}
        <View style={style}>{children}</View>
      </View>
    </PageMax>
  );
}
