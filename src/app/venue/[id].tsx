import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useFocusEffect, useLocalSearchParams, useNavigation } from 'expo-router';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  Copy,
  IdCard,
  Bath,
  CalendarDays,
  CirclePause,
  Car,
  ChevronDown,
  CircleCheck,
  Coffee,
  FileText,
  GlassWater,
  Heart,
  Lightbulb,
  Banknote,
  MapPin,
  Moon,
  Share2,
  Shirt,
  ShowerHead,
  Star,
  Sun,
  Sunrise,
  Sunset,
  Umbrella,
  UsersRound,
  type LucideIcon,
  ChevronRight,
  Swords,
} from 'lucide-react-native';
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ComponentRef, type RefObject } from 'react';
import * as Clipboard from 'expo-clipboard';
import {
  Linking,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  useWindowDimensions,
  View,
  type ScrollViewInstance,
} from 'react-native';
import { BlurTargetView, BlurView } from 'expo-blur';
import { setStatusBarStyle } from 'expo-status-bar';
import Animated, {
  cancelAnimation,
  Easing,
  FadeIn,
  LinearTransition,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { PinDrop } from '@/components/icons/pin-drop';
import { Alert } from '@/components/ui/dialog';
import { SlotTicket } from '@/components/ticket/slot-ticket';
import { Stripes } from '@/components/ui/stripes';
import { StickyHeader, useScrolled } from '@/components/ui/sticky-header';
import { Button } from '@/components/ui/button';
import { Card, Divider } from '@/components/ui/card';
import { IconButton } from '@/components/ui/icon-button';
import { CalendarModal } from '@/components/ui/calendar';
import { Photo } from '@/components/ui/photo';
import { PressableScale } from '@/components/ui/pressable-scale';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/ui/states';
import { Text } from '@/components/ui/text';
import * as api from '@/features/api/client';
import { haversineKm } from '@/lib/places';
import { ReviewsTab } from '@/components/venue/reviews';
import { markSlots, qk, useReviews, useSlots, useToggleSaved, useVenue, useVenueDeals } from '@/features/api/queries';
import { useAppConfig, useLiveSlots } from '@/features/api/realtime';
import { pageStatusBar } from '@/theme/theme-provider';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { useTransitionSettled } from '@/lib/use-transition-settled';
import { ApiError, type Slot, type VenueDetail } from '@/features/api/types';
import { useIsSaved } from '@/features/api/saved-store';
import { useAuthGate } from '@/features/session/auth-gate';
import { useSession } from '@/features/session/session';
import { formatDistance } from '@/lib/geo';
import { haptic } from '@/lib/haptics';
import { newIdempotencyKey } from '@/lib/ids';
import { formatTaka, priceUnit, startingPriceOf } from '@/lib/money';
import { footballFormats, SPORT_EMOJI, SPORT_LABEL, sportsOf } from '@/lib/sports';
import { SportTags } from '@/components/venue/sport-tags';
import { PayAndExtras, TurfOffers } from '@/components/venue/turf-deals';
import {
  addDays,
  dayOfMonth,
  dayPart,
  dhakaToday,
  formatDay,
  formatDuration,
  calendarDay,
  formatRange,
  formatRangeSpaced,
  monthYear,
  weekday,
  type DayKey,
  type DayPart,
} from '@/lib/time';
import { SHEET_MAX, useCentred, usePageInset } from '@/lib/layout';
import { colors, font, gutter, radius, shadow, space } from '@/theme/tokens';
import { createStyles } from '@/theme/styles';

const DAYS_AHEAD = 60; // booking horizon until the server's config loads (it sets the real one)
const PARTS: { key: DayPart; label: string; icon: LucideIcon }[] = [
  { key: 'morning', label: 'Morning', icon: Sunrise },
  { key: 'afternoon', label: 'Afternoon', icon: Sun },
  { key: 'evening', label: 'Evening', icon: Sunset },
  { key: 'night', label: 'Night', icon: Moon },
];
const HERO_BTN = 40;
const SHEET_OVERLAP = 28; // content sheet radius = how far it overlaps the photo
const MAX_SLOTS = 6; // per order (the server enforces the same limit)
type Picked = Slot & { day: DayKey };

const AMENITY_ICON: Record<string, LucideIcon> = {
  Floodlights: Lightbulb,
  Parking: Car,
  'Changing room': Shirt,
  'Drinking water': GlassWater,
  Washroom: Bath,
  Showers: ShowerHead,
  Café: Coffee,
  Roof: Umbrella,
};
type Tab = 'book' | 'details' | 'reviews';
const FIRST_BATCH = 8;

export default function VenueScreen() {
  // `day`: open on that date (e.g. from a "slot is free" notification), if it's today or later.
  // `slot`: a time to pick for them once that day has loaded ("Play there again"), if it's still free.
  const { id, day: dayParam, slot: slotParam } = useLocalSearchParams<{ id: string; day?: string; slot?: string }>();
  const insets = useSafeAreaInsets();
  const edge = usePageInset(gutter); // tablets: the photo fills the window, the content stays in the middle
  const { width, height: windowH } = useWindowDimensions();
  const { place, placeSet } = useSession();
  const { requireAuth } = useAuthGate();
  const qc = useQueryClient();
  const today = dhakaToday();

  const [day, setDay] = useState<DayKey>(() =>
    dayParam && /^\d{4}-\d{2}-\d{2}$/.test(dayParam) && dayParam >= today ? (dayParam as DayKey) : today,
  );
  const [viewAt, setViewAt] = useState(() => Date.now()); // when this day came into view
  const horizon = useAppConfig().data?.horizonDays ?? DAYS_AHEAD;
  // Yesterday's sessions that haven't started yet (e.g. Friday's 1:00 AM session, or a turf open
  // 6 PM–10 AM) are still bookable: a "Late" chip comes first while there are any. The API lists
  // only sessions still ahead, so this works for any opening hours.
  const lastNightDay = addDays(today, -1);
  const lastNight = useQuery({
    queryKey: [...qk.slots(id, lastNightDay), 'peek'],
    queryFn: ({ signal }) => api.getSlots(id, lastNightDay, signal),
    staleTime: 60_000,
  });
  const hasLastNight = (lastNight.data?.slots.length ?? 0) > 0;
  const days = useMemo(
    () => [...(hasLastNight ? [lastNightDay] : []), ...Array.from({ length: Math.max(1, horizon) }, (_, i) => addDays(today, i))],
    [today, horizon, hasLastNight, lastNightDay],
  );
  // Picked slots, kept across day changes (one order can span days at this turf).
  const [picked, setPicked] = useState<Picked[]>([]);
  const [wanted, setWanted] = useState(slotParam);
  const [photoIndex, setPhotoIndex] = useState(0);
  const [tab, setTabRaw] = useState<Tab>('book');
  // Panes are mounted on first visit and then kept alive (hidden), so switching back never rebuilds them.
  const [visited, setVisited] = useState<Record<Tab, boolean>>({ book: true, details: false, reviews: false });
  // Lime underline slides on the UI thread the instant you tap, independent of React rendering.
  const tabX = useRef<Partial<Record<Tab, { x: number; w: number }>>>({});
  const scrollY = useSharedValue(0);
  const lineX = useSharedValue(0);
  const lineW = useSharedValue(0);
  const moveLine = (t: Tab, animate: boolean) => {
    const m = tabX.current[t];
    if (!m) return;
    const cfg = { duration: 240, easing: Easing.bezier(0.22, 1, 0.36, 1) };
    const slide = animate && lineW.get() > 0; // first placement snaps; later moves slide
    lineX.set(slide ? withTiming(m.x, cfg) : m.x);
    lineW.set(slide ? withTiming(m.w, cfg) : m.w);
  };
  const lineStyle = useAnimatedStyle(() => ({ width: lineW.get(), transform: [{ translateX: lineX.get() }] }));
  // Switching tabs never shrinks the page under your thumb: the new tab is at least tall enough
  // to fill down to the bottom of the screen, so the scroll position (and the tab bar) stay put.
  // No taller, or a short tab would end in a long empty page.
  const tabH = useRef(0);
  const contentH = useRef(0);
  const viewH = useRef(0);
  const [tabMinH, setTabMinH] = useState(0);
  const setTab = (t: Tab) => {
    if (t === tab) return;
    moveLine(t, true);
    const below = Math.max(0, contentH.current - scrollY.get() - viewH.current);
    setTabMinH(Math.max(0, tabH.current - below));
    setVisited((v) => (v[t] ? v : { ...v, [t]: true }));
    setTabRaw(t);
  };
  const [calendarOpen, setCalendarOpen] = useState(false);
  const holdKey = useRef<string | null>(null);
  const dateScroll = useRef<ScrollViewInstance>(null);
  const galleryRef = useRef<ComponentRef<typeof View>>(null); // Android: what the photo buttons blur

  const venue = useVenue(id);
  // The extras it sells.
  const deals = useVenueDeals(id);
  // Day handling, built for fast tapping:
  //  - `day` drives the date chips and updates instantly.
  //  - `gridDay` (deferred) re-renders the ticket grid at low priority, so a new tap interrupts it.
  //  - `queryDay` asks the server: immediately if the day is already cached, otherwise once taps
  //    settle (160 ms). Superseded requests are aborted by React Query (the signal is wired through).
  const gridDay = useDeferredValue(day);
  const settledDay = useDebouncedValue(gridDay, 160);
  const queryDay = qc.getQueryData(qk.slots(id, gridDay)) !== undefined ? gridDay : settledDay;
  const liveSince = useLiveSlots(id, queryDay); // instant updates when someone else holds or books
  const slots = useSlots(id, queryDay, liveSince > 0);
  const shownDay = slots.data?.day;
  // Never show a remembered copy of a day as if it were current: a day only shows once its
  // slots were loaded just now (since this day came into view), or while the live feed has
  // been keeping them current. Otherwise it shows as loading while it is re-checked.
  // (`viewAt` is set when the screen opens and on every date tap.)
  const checked =
    !!slots.data && !slots.isPlaceholderData && (slots.dataUpdatedAt >= viewAt || (liveSince > 0 && slots.dataUpdatedAt >= liveSince));
  const recheck = slots.refetch;
  useEffect(() => {
    if (shownDay === day && !checked && !slots.isFetching && !slots.isError) void recheck();
  }, [shownDay, day, checked, slots.isFetching, slots.isError, recheck]);
  const slotState: SlotState =
    slots.isError && queryDay === day && !slots.isFetching
      ? 'error'
      : !slots.data
        ? 'first'
        : shownDay !== day || !checked
          ? 'loading'
          : 'ready';
  if (wanted && slotState === 'ready' && slots.data) {
    // Once only: after this the picks are theirs. If it was just taken, the day simply opens.
    setWanted(undefined);
    const s = slots.data.slots.find((x) => x.id === wanted);
    if (s && (s.status === 'available' || s.status === 'mine')) setPicked((cur) => (cur.length ? cur : [{ ...s, day: slots.data.day }]));
  }
  const reviews = useReviews(id, visited.reviews);
  const toggle = useToggleSaved();
  const v = venue.data;
  // Light first frame while the screen fades in (see the gallery below).
  const settled = useTransitionSettled();
  // The title only fades in when it arrives after the screen (not when it was cached).
  const [titleWasMissing] = useState(() => !v);
  const isSaved = useIsSaved(id, !!v?.isSaved);

  const grouped = useMemo(() => {
    const g: Record<DayPart, Slot[]> = { morning: [], afternoon: [], evening: [], night: [] };
    slots.data?.slots.forEach((s) => g[dayPart(s.start)].push(s));
    return g;
  }, [slots.data]);

  // Drop picks on the day in view that someone else just took (others are re-checked by the server).
  // Your own hold counts as selectable: continuing with the same slots resumes it.
  const chosen = useMemo(
    () =>
      picked.flatMap((p) => {
        if (!slots.data || p.day !== slots.data.day || !checked) return [p]; // only drop on checked data
        const live = slots.data.slots.find((s) => s.id === p.id);
        return live && (live.status === 'available' || live.status === 'mine') ? [{ ...p, price: live.price, offer: live.offer }] : [];
      }),
    [picked, slots.data, checked],
  );
  const chosenIds = useMemo(() => new Set(chosen.map((p) => p.id)), [chosen]);
  /** "Tell me if it frees up" on a booked time (or stop waiting for it). */
  const offerWaitlist = useCallback(
    (slotDay: DayKey, s: Slot) => {
      if (!v) return;
      const when = `${formatDay(calendarDay(slotDay, s.start), { year: false })}, ${formatRangeSpaced(s.start, s.end)}`;
      void api
        .myWaitlist(v.id)
        .catch(() => ({ items: [] as api.WaitItem[] }))
        .then(({ items }) => {
          const waiting = items.some((w) => w.day === slotDay && w.start === s.start);
          if (waiting)
            return Alert.alert('You’re on the waitlist', `We’ll tell you if ${when} frees up.`, [
              { text: 'Keep waiting', style: 'cancel' },
              { text: 'Stop waiting', style: 'destructive', onPress: () => void api.leaveWaitlist(v.id, slotDay, s.start).catch(() => {}) },
            ]);
          Alert.alert('This time is booked', `Want us to tell you if ${when} frees up? Then it’s first come, first served.`, [
            { text: 'Not now', style: 'cancel' },
            {
              text: 'Notify me',
              onPress: () =>
                void api
                  .joinWaitlist(v.id, slotDay, s.start)
                  .then(() => {
                    haptic.success();
                    Alert.alert('You’re on the waitlist', 'We’ll send you a notification if it frees up.');
                  })
                  .catch((e) => Alert.alert('Couldn’t add you', e instanceof Error ? e.message : 'Please try again.')),
            },
          ]);
        });
    },
    [v],
  );
  // Stable identity: tickets are memoised, so a tab tap or a pick never re-renders the whole grid.
  const togglePick = useCallback(
    (s: Slot) => {
      // A booked slot with a squad recruiting opens that squad (the organiser gets Manage).
      if (s.status === 'booked' && s.squad) {
        router.push(s.squad.host ? (`/match/${s.squad.id}` as const) : (`/game/${s.squad.id}` as const));
        return;
      }
      // Booked (or someone's paying for it): offer to tell them if it frees up.
      if (s.status === 'booked' || s.status === 'held') {
        const slotDay = (s.id.split(':')[1] as DayKey) ?? day;
        requireAuth('Sign in to hear when it frees up', () => offerWaitlist(slotDay, s));
        return;
      }
      setPicked((cur) => {
        if (cur.some((p) => p.id === s.id)) return cur.filter((p) => p.id !== s.id);
        if (cur.length >= MAX_SLOTS) {
          haptic.error();
          Alert.alert('That’s the maximum', `You can book up to ${MAX_SLOTS} slots in one go.`);
          return cur;
        }
        // The slot's own id carries its date (`venue:YYYY-MM-DD:start`), never the date strip's state.
        return [...cur, { ...s, day: (s.id.split(':')[1] as DayKey) ?? day }];
      });
    },
    [day, requireAuth, offerWaitlist],
  );
  const distance = v && placeSet ? formatDistance(haversineKm(place.lat, place.lng, v.latitude, v.longitude)) : '';

  const hold = useMutation({
    mutationFn: (list: Picked[]) => {
      holdKey.current ??= newIdempotencyKey();
      return api.createHold(
        list.map((p) => p.id),
        holdKey.current,
      );
    },
    onSuccess: (h, list) => {
      holdKey.current = null;
      markSlots(
        qc,
        id,
        list.map((p) => p.id),
        'mine',
        h.holdId,
      ); // yours, the moment you come back
      qc.setQueryData(qk.hold(h.holdId), h);
      qc.invalidateQueries({ queryKey: qk.myHolds });
      qc.invalidateQueries({ queryKey: ['slots'] }); // this cart's slots (and any cart it replaced) refresh everywhere
      router.push({ pathname: '/checkout', params: { holdId: h.holdId } });
    },
    onError: (e) => {
      holdKey.current = null;
      haptic.error();
      const taken = e instanceof ApiError && e.code === 'slot_taken';
      Alert.alert(taken ? 'Slot just got taken' : 'Could not hold these slots', e.message);
      // Keep the picks for a retry (no signal, too many tries…); only a taken slot starts over.
      if (taken) setPicked([]);
      slots.refetch();
    },
  });

  const pickDay = useCallback((d: DayKey) => {
    setDay(d);
    setViewAt(Date.now());
  }, []);
  const openCalendar = useCallback(() => setCalendarOpen(true), []);
  const noneOpen = slotState === 'ready' && !slots.data!.slots.some((s) => s.status === 'available' || s.status === 'mine');

  // Never over half the window (a tablet on its side).
  const heroH = Math.round(Math.min(width * 0.68, windowH * (width >= 700 ? 0.42 : 0.5))) + insets.top * 0.4;
  // Header goes white (and shows the name) once the photo has scrolled under it.
  const barAt = heroH - insets.top - HERO_BTN - space[4];
  const scrolled = useScrolled(barAt);
  // Scroll (`scrollY`) tracked on the UI thread: drives the photo parallax and flips the header past `barAt`.
  const pastBar = useSharedValue(false);
  const setPast = scrolled.setPast;
  const onScroll = useAnimatedScrollHandler((e) => {
    const y = e.contentOffset.y;
    scrollY.set(y);
    const now = y > barAt;
    if (now !== pastBar.get()) {
      pastBar.set(now);
      scheduleOnRN(setPast, now);
    }
  });
  // Photo moves at ~half speed (the sheet slides over it); pulling down stretches it (iOS bounce).
  const parallax = useAnimatedStyle(() => {
    const y = scrollY.get();
    if (y < 0) return { transform: [{ translateY: y / 2 }, { scale: 1 + -y / heroH }] };
    return { transform: [{ translateY: Math.min(y, heroH) * 0.45 }] };
  });
  const [pageH, setPageH] = useState(windowH);
  const edgeStripes = useAnimatedStyle(() => ({ transform: [{ translateY: scrollY.get() - (heroH - SHEET_OVERLAP) }] }));
  const titleStyle = useAnimatedStyle(() => ({ opacity: scrolled.progress.get() }));
  // Light status bar over the photo, dark once the header turns white; only while this
  // screen is in front, and always back to dark when leaving (checkout is white).
  // iOS reads it from this screen's options (react-native-screens); Android from StatusBar.
  const navigation = useNavigation();
  useFocusEffect(
    useCallback(() => {
      const style = scrolled.isScrolled ? pageStatusBar() : 'light';
      navigation.setOptions({ statusBarStyle: style });
      setStatusBarStyle(style, true);
      return () => setStatusBarStyle(pageStatusBar(), true);
    }, [scrolled.isScrolled, navigation]),
  );

  const openMap = useCallback(
    // The owner's own Google Maps link points at the exact place; otherwise the saved coordinates.
    () => v && Linking.openURL(v.mapUrl || `https://www.google.com/maps/search/?api=1&query=${v.latitude},${v.longitude}`),
    [v],
  );

  if (venue.isError && !v) {
    return (
      <View style={[styles.root, { paddingTop: insets.top + space[2] }]}>
        <View style={[styles.errorBar, { paddingHorizontal: edge }]}>
          <IconButton icon={ArrowLeft} label="Go back" onPress={() => (router.canGoBack() ? router.back() : router.replace('/explore'))} />
        </View>
        <ErrorState message={venue.error.message} onRetry={venue.refetch} />
      </View>
    );
  }

  // Light first frame while the screen fades in; photos 2+, live blurs and the booking pane
  // mount right after, so the transition itself gets every frame (no "pop").
  const allPhotos = v?.photos.length ? v.photos : [null];
  const gallery = settled ? allPhotos : allPhotos.slice(0, 1);
  const btnVariant = scrolled.isScrolled ? 'light' : 'blur';
  const blurTarget = settled ? galleryRef : undefined;

  return (
    <View style={styles.root} onLayout={(e) => setPageH(e.nativeEvent.layout.height)}>
      {/* Behind the scroller: fills the screen and never moves. */}
      <Stripes />
      <Animated.ScrollView
        showsVerticalScrollIndicator={false}
        onScroll={onScroll}
        onLayout={(e) => {
          viewH.current = e.nativeEvent.layout.height;
        }}
        onContentSizeChange={(_, h) => {
          contentH.current = h;
        }}
        scrollEventThrottle={16}
        contentContainerStyle={{ paddingBottom: 110 + insets.bottom }}>
        {/* ── Gallery (full-bleed, parallax) ──────────────────── */}
        <View style={[styles.hero, { height: heroH }]}>
          <View style={styles.heroClip}>
            <Animated.View style={[styles.heroPhoto, { height: heroH }, parallax]}>
              <BlurTargetView ref={galleryRef} style={StyleSheet.absoluteFill}>
                <ScrollView
                  horizontal
                  pagingEnabled
                  showsHorizontalScrollIndicator={false}
                  onMomentumScrollEnd={(e) => setPhotoIndex(Math.round(e.nativeEvent.contentOffset.x / width))}>
                  {gallery.map((p, i) => (
                    <Photo key={i} source={p} style={{ width, height: heroH }} rounded={0} priority={i === 0 ? 'high' : 'low'} />
                  ))}
                </ScrollView>
              </BlurTargetView>
            </Animated.View>
          </View>
          <View style={[styles.counter, { right: edge }]}>
            {!settled ? null : Platform.OS === 'ios' ? (
              <BlurView intensity={30} tint="dark" style={StyleSheet.absoluteFill} />
            ) : Platform.OS === 'android' && Number(Platform.Version) >= 31 ? (
              <BlurView intensity={30} tint="dark" blurTarget={blurTarget} blurMethod="dimezisBlurView" style={StyleSheet.absoluteFill} />
            ) : null}
            <Text variant="caption" color={colors.textOnDark}>
              {photoIndex + 1} / {allPhotos.length}
            </Text>
          </View>
        </View>

        {/* Content sheet: rounded top, overlaps the photo and slides over it. */}
        <View style={[styles.body, { paddingHorizontal: edge }]}>
          {/* Only the rounded edge over the photo has its own background; its stripes are held in line
              with the ones behind the page. */}
          <View pointerEvents="none" style={styles.edge}>
            <Animated.View style={[styles.edgeStripes, { height: pageH }, edgeStripes]}>
              <Stripes />
            </Animated.View>
          </View>
          {/* ── Title block ─────────────────────────────────────── */}
          {v ? (
            <Animated.View entering={titleWasMissing ? FadeIn.duration(180) : undefined} style={styles.titleBlock}>
              <SportTags venue={v} onPage />
              {/* Name on the left, rating on the right, sharing one baseline row. */}
              <View style={styles.nameRow}>
                <Text variant="h2" style={[styles.name, styles.flex]}>
                  {v.name}
                </Text>
                {v.reviewCount > 0 ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Rated ${v.rating.toFixed(1)} from ${v.reviewCount} ${v.reviewCount === 1 ? 'review' : 'reviews'}`}
                    onPress={() => setTab('reviews')}
                    style={styles.ratingBox}
                    hitSlop={8}>
                    <Star size={15} color="#F5B301" fill="#F5B301" />
                    <Text variant="bodyStrong" style={styles.ratingNum}>
                      {v.rating.toFixed(1)}
                    </Text>
                    <Text variant="body" color={colors.textMuted} style={styles.address}>
                      ({v.reviewCount} {v.reviewCount === 1 ? 'review' : 'reviews'})
                    </Text>
                  </Pressable>
                ) : null}
              </View>
              {/* Supporting facts: one muted list with a shared icon column, under the title. */}
              <View style={styles.meta}>
                <View style={[styles.metaRow, styles.metaRowTop]}>
                  <MapPin size={16} color={colors.textMuted} strokeWidth={1.7} style={styles.metaIconTop} />
                  <Text variant="body" color={colors.textMuted} style={[styles.flex, styles.address]}>
                    {distance ? `${v.shortAddress} · ${distance} away` : v.shortAddress}
                  </Text>
                  <Pressable accessibilityRole="link" onPress={openMap} hitSlop={8} style={styles.mapLink}>
                    <Text variant="labelStrong">Map</Text>
                    <ArrowUpRight size={16} color={colors.ink} strokeWidth={2.2} />
                  </Pressable>
                </View>
                <View style={styles.metaRow}>
                  <Banknote size={16} color={colors.textMuted} strokeWidth={1.7} />
                  <Text variant="body" color={colors.textMuted} style={styles.address}>
                    Starting at{'  '}
                    <Text variant="bodyStrong" style={styles.fromPrice}>
                      {formatTaka(startingPriceOf(v).amount)}
                    </Text>{' '}
                    / {priceUnit(startingPriceOf(v))}
                  </Text>
                  {v.offers?.length ? (
                    <View style={styles.offerTag}>
                      <Text variant="caption" color={colors.charcoal}>
                        {`Up to ${Math.max(...v.offers.map((o) => o.percent))}% off`}
                      </Text>
                    </View>
                  ) : null}
                </View>
                {v.ref ? <TurfId value={v.ref} /> : null}
              </View>
            </Animated.View>
          ) : (
            <View style={styles.titleBlock}>
              <Skeleton width={180} height={28} r={radius.pill} />
              <Skeleton width="70%" height={28} />
              <Skeleton width="45%" height={16} />
              <Skeleton width="80%" height={16} />
            </View>
          )}

          {/* ── Owner paused bookings: say so before the slots ──── */}
          {v?.bookingPaused || v?.bookingNotice ? (
            <View style={styles.paused} accessibilityRole="alert">
              <CirclePause size={18} color={colors.warningText} strokeWidth={2} />
              <View style={styles.flex}>
                <Text variant="bodyStrong" color={colors.warningText}>
                  Not taking bookings right now
                </Text>
                {v.bookingNotice ? (
                  <Text variant="body" color={colors.warningText} style={styles.pausedNote}>
                    {v.bookingNotice}
                  </Text>
                ) : null}
              </View>
            </View>
          ) : null}

          {/* ── Amenities strip ─────────────────────────────────── */}
          {v ? <AmenityStrip v={v} /> : <Skeleton height={84} r={radius.lg} />}

          {/* ── Offers (already in the prices). Promo codes are never shown: players get them from us and
              type them at checkout. ── */}
          {v ? <TurfOffers offers={v.offers ?? []} /> : null}

          {/* ── Tabs ────────────────────────────────────────────── */}
          <View style={styles.tabs} accessibilityRole="tablist">
            {(
              [
                ['book', 'Book a slot'],
                ['details', 'Details'],
                ['reviews', 'Reviews'],
              ] as const
            ).map(([key, label]) => {
              const active = tab === key;
              return (
                <Pressable
                  key={key}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  onPress={() => {
                    haptic.select();
                    setTab(key);
                  }}
                  onLayout={(e) => {
                    const { x, width } = e.nativeEvent.layout;
                    tabX.current[key] = { x, w: width };
                    // The active label is bolder (a touch wider): keep the underline exactly under it.
                    if (key === tab) moveLine(key, true);
                  }}
                  hitSlop={{ top: 8, bottom: 8 }}
                  style={styles.tab}>
                  <Text variant={active ? 'bodyStrong' : 'body'} color={active ? colors.text : colors.textMuted}>
                    {label}
                  </Text>
                </Pressable>
              );
            })}
            <Animated.View pointerEvents="none" style={[styles.tabLine, lineStyle]} />
          </View>

          <View style={{ minHeight: tabMinH }} onLayout={(e) => (tabH.current = e.nativeEvent.layout.height)}>
            <View style={[styles.gap, tab !== 'book' && styles.hidden]}>
              {settled ? (
                <BookPane
                  v={v}
                  days={days}
                  day={day}
                  onPickDay={pickDay}
                  onOpenCalendar={openCalendar}
                  dateScroll={dateScroll}
                  grouped={grouped}
                  selectedIds={chosenIds}
                  onPick={togglePick}
                  state={slotState}
                  revealKey={slotState === 'ready' ? (shownDay ?? null) : null}
                  errorMessage={slots.error?.message}
                  onRetry={slots.refetch}
                  noneOpen={noneOpen}
                />
              ) : (
                <BookPanePlaceholder />
              )}
              {v ? <PayAndExtras partPayment={v.partPayment} extras={deals.data?.extras ?? []} /> : null}
              {/* No booking yet, but looking for a team to play here. */}
              {v && !v.bookingPaused ? <OpenChallenge id={v.id} /> : null}
            </View>
            {visited.details && v ? (
              <View style={tab !== 'details' && styles.hidden}>
                <DetailsTab v={v} onDirections={openMap} />
              </View>
            ) : null}
            {visited.reviews ? (
              <View style={tab !== 'reviews' && styles.hidden}>
                <ReviewsTab
                  venueId={id}
                  data={reviews.data}
                  loading={reviews.isPending && !reviews.error}
                  error={reviews.error}
                  onRetry={() => void reviews.refetch()}
                />
              </View>
            ) : null}
          </View>
        </View>
      </Animated.ScrollView>

      {/* Sticky header: transparent over the photo, white with the name once scrolled. */}
      <StickyHeader progress={scrolled.progress} from="rgba(255,255,255,0)" floating style={styles.stickyBar}>
        <View style={[styles.heroBar, { paddingHorizontal: edge - gutter }]}>
          <IconButton
            icon={ArrowLeft}
            label="Go back"
            variant={btnVariant}
            blurTarget={blurTarget}
            size={HERO_BTN}
            onPress={() => router.back()}
          />
          <Animated.View style={[styles.barTitle, titleStyle]} pointerEvents="none">
            <Text variant="title" align="center" style={styles.barName}>
              {v?.name ?? ''}
            </Text>
          </Animated.View>
          <View style={styles.row}>
            <IconButton
              icon={Share2}
              label="Share turf"
              variant={btnVariant}
              blurTarget={blurTarget}
              size={HERO_BTN}
              onPress={() => v && Share.share(shareContent(v))}
            />
            <IconButton
              icon={Heart}
              label={isSaved ? 'Remove from saved' : 'Save turf'}
              variant={btnVariant}
              blurTarget={blurTarget}
              size={HERO_BTN}
              fill={isSaved ? colors.danger : undefined}
              iconColor={isSaved ? colors.danger : undefined}
              onPress={() => {
                if (!v) return;
                haptic.select();
                // A guest signs in first; then the turf is saved (it can't have been saved before).
                requireAuth('Sign in to save this turf', () => toggle.mutate({ venueId: v.id, value: !isSaved }));
              }}
            />
          </View>
        </View>
      </StickyHeader>

      {/* ── Price bar: slides up only once a slot is picked ───── */}
      <PriceBar
        picks={chosen}
        bottomInset={insets.bottom}
        loading={hold.isPending}
        onContinue={() => {
          if (!chosen.length) return;
          // Guests sign in here; the picked slots wait on this screen and checkout opens after.
          requireAuth(chosen.length > 1 ? 'Sign in to book these slots' : 'Sign in to book this slot', () => hold.mutate(chosen));
        }}
      />

      <CalendarModal
        visible={calendarOpen}
        title="Select date"
        value={[day]}
        min={today}
        max={days[days.length - 1]}
        onConfirm={([d]) => {
          if (!d) return;
          pickDay(d);
          const index = days.indexOf(d);
          requestAnimationFrame(() => dateScroll.current?.scrollTo({ x: Math.max(0, index * 74 - 8), animated: true }));
        }}
        onClose={() => setCalendarOpen(false)}
      />
    </View>
  );
}

type BarContent = { key: string; summary: string; total: number; was: number; extra: string; cta: string };

/**
 * Compact dark bar with your picks; hidden when nothing is picked.
 * Keeps the last content while sliding away, so it never blanks mid-animation.
 */
function PriceBar({
  picks,
  bottomInset,
  loading,
  onContinue,
}: {
  picks: Picked[];
  bottomInset: number;
  loading: boolean;
  onContinue: () => void;
}) {
  const edge = useCentred(SHEET_MAX, space[4]);
  let content: BarContent | null = null;
  if (picks.length) {
    const one = picks.length === 1 ? picks[0] : null;
    const days = [...new Set(picks.map((p) => p.day))].sort();
    content = {
      key: 'picks',
      summary: one
        ? `${formatDay(calendarDay(one.day, one.start), { year: false })} · ${formatRange(one.start, one.end)}`
        : `${picks.length} slots  ·  ${days.length === 1 ? formatDay(days[0], { year: false }) : `${days.length} days`}`,
      total: picks.reduce((n, p) => n + p.price, 0),
      // Before the turf's offer, shown struck through when there is one.
      was: picks.reduce((n, p) => n + (p.offer?.was ?? p.price), 0),
      extra: formatDuration(picks.reduce((n, p) => n + (p.end - p.start), 0)),
      cta: 'Continue',
    };
  }
  const open = !!content;
  const [last, setLast] = useState<BarContent | null>(content);
  if (
    content &&
    (content.summary !== last?.summary || content.total !== last?.total || content.was !== last?.was || content.cta !== last?.cta)
  )
    setLast(content);
  const shown = content ?? last;
  const visible = useSharedValue(open ? 1 : 0);
  useEffect(() => {
    visible.set(
      withTiming(open ? 1 : 0, { duration: open ? 300 : 220, easing: open ? Easing.bezier(0.22, 1, 0.36, 1) : Easing.in(Easing.quad) }),
    );
  }, [open, visible]);
  const anim = useAnimatedStyle(() => ({
    opacity: visible.get(),
    transform: [{ translateY: (1 - visible.get()) * 120 }],
  }));
  return (
    <Animated.View pointerEvents={open ? 'auto' : 'none'} style={[styles.priceWrap, { left: edge, right: edge, bottom: Math.max(bottomInset, space[3]) }, anim]}>
      <View style={[styles.priceBar, shadow.float]}>
        <View style={styles.priceText}>
          <Text variant="caption" color={colors.textOnDarkMuted}>
            {shown?.summary ?? ''}
          </Text>
          <Text variant="h3" color={colors.textOnDark} style={styles.price}>
            {shown ? formatTaka(shown.total) : ''}
            {shown && shown.was > shown.total ? (
              <Text variant="caption" color={colors.textOnDarkMuted} style={styles.was}>
                {`  ${formatTaka(shown.was)}`}
              </Text>
            ) : null}
            <Text variant="caption" color={colors.textOnDarkMuted}>
              {shown ? `   ${shown.extra}` : ''}
            </Text>
          </Text>
        </View>
        <Button
          label={shown?.cta ?? 'Continue'}
          trailingIcon={ArrowRight}
          small
          loading={loading}
          onPress={onContinue}
          style={styles.continue}
        />
      </View>
    </Animated.View>
  );
}

/* ── Pieces ─────────────────────────────────────────────────── */

/** The football pitch size and the top amenities. One or two are small tiles; three or four share the full width. */
function AmenityStrip({ v }: { v: VenueDetail }) {
  const size = footballFormats(v)[0];
  const items: { icon: LucideIcon; label: string }[] = [
    ...(size ? [{ icon: UsersRound, label: size }] : []),
    ...v.amenities
      .filter((a) => AMENITY_ICON[a])
      .slice(0, 3)
      .map((a) => ({ icon: AMENITY_ICON[a], label: a })),
  ];
  if (!items.length) return null;
  const few = items.length < 3;
  return (
    <Card padded={false} style={[styles.strip, few && styles.stripFew]}>
      {items.map((it, i) => (
        <View key={it.label} style={[styles.stripItem, few && styles.stripItemFew, i > 0 && styles.stripDivider]}>
          <it.icon size={20} color={colors.ink} strokeWidth={1.4} />
          <Text variant="body" color={colors.textMuted} align="center" style={styles.stripLabel}>
            {it.label}
          </Text>
        </View>
      ))}
    </Card>
  );
}

type SlotState = 'first' | 'loading' | 'ready' | 'error';

/** One date in the strip. Memoised: a tap re-renders just the two chips that changed. */
const DateChip = memo(function DateChip({ d, active, onPick }: { d: DayKey; active: boolean; onPick: (d: DayKey) => void }) {
  // A day before today only shows for its late sessions after midnight.
  const late = d < dhakaToday();
  return (
    <PressableScale
      scaleTo={0.94}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={late ? `Late sessions from ${formatDay(d)}` : formatDay(d)}
      onPress={() => {
        haptic.select();
        onPick(d);
      }}
      style={[styles.date, active && styles.dateOn]}>
      <Text variant="label" color={active ? colors.charcoal : colors.textMuted}>
        {late ? 'Late' : weekday(d)}
      </Text>
      <Text variant="bodyStrong" color={active ? colors.charcoal : colors.ink} style={styles.dateNum}>
        {String(dayOfMonth(d)).padStart(2, '0')}
      </Text>
    </PressableScale>
  );
});

/**
 * The "Book a slot" tab. Memoised with stable props, so switching tabs, scrolling past the
 * header or opening the price bar never re-renders the date strip or the ticket grid.
 */
/** Plain (unanimated) stand-in for the booking pane during the opening transition. */
function BookPanePlaceholder() {
  return (
    <View style={styles.placeholderCard}>
      <View style={[styles.placeholderBar, { width: '40%' }]} />
      <View style={styles.placeholderRow}>
        {[0, 1, 2, 3, 4].map((i) => (
          <View key={i} style={styles.placeholderChip} />
        ))}
      </View>
      <View style={[styles.placeholderBar, { width: '34%' }]} />
      <View style={styles.placeholderRow}>
        <View style={styles.placeholderTicket} />
        <View style={styles.placeholderTicket} />
      </View>
    </View>
  );
}

const BookPane = memo(function BookPane({
  v,
  days,
  day,
  onPickDay,
  onOpenCalendar,
  dateScroll,
  grouped,
  selectedIds,
  onPick,
  state,
  revealKey,
  errorMessage,
  onRetry,
  noneOpen,
}: {
  v?: VenueDetail;
  days: DayKey[];
  day: DayKey;
  onPickDay: (d: DayKey) => void;
  onOpenCalendar: () => void;
  dateScroll: RefObject<ScrollViewInstance | null>;
  grouped: Record<DayPart, Slot[]>;
  selectedIds: Set<string>;
  onPick: (s: Slot) => void;
  state: SlotState;
  revealKey: string | null;
  errorMessage?: string;
  onRetry: () => void;
  noneOpen: boolean;
}) {
  const [rulesOpen, setRulesOpen] = useState(false);
  // Session length of the day shown (custom sessions can differ by day): "60 min each" / "60–120 min".
  const lengthLabel = useMemo(() => {
    if (state !== 'ready') return null;
    const lens = Object.values(grouped).flatMap((list) => list.map((s) => s.end - s.start));
    if (!lens.length) return null;
    const lo = Math.min(...lens);
    const hi = Math.max(...lens);
    return lo === hi ? `${lo} min each` : `${lo}–${hi} min`;
  }, [grouped, state]);
  return (
    <>
      <Card style={styles.bookCard}>
        {/* Select date */}
        <View style={styles.cardHead}>
          <Text variant="title">Select date</Text>
          <Pressable accessibilityRole="button" onPress={onOpenCalendar} style={styles.monthBtn} hitSlop={6}>
            <CalendarDays size={18} color={colors.ink} strokeWidth={1.8} />
            <Text variant="label">{monthYear(day)}</Text>
            <ChevronDown size={16} color={colors.ink} strokeWidth={2.2} />
          </Pressable>
        </View>
        <ScrollView ref={dateScroll} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.dates}>
          {days.map((d) => (
            <DateChip key={d} d={d} active={d === day} onPick={onPickDay} />
          ))}
        </ScrollView>

        {/* Choose a time */}
        <View style={[styles.cardHead, styles.mtLg]}>
          <Text variant="title">Choose a time</Text>
          {lengthLabel ? (
            <Text variant="label" color={colors.textMuted}>
              {lengthLabel}
            </Text>
          ) : null}
        </View>

        {state === 'first' ? (
          <View style={styles.skeletonGrid}>
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} width="47%" height={72} r={radius.sm} />
            ))}
          </View>
        ) : state === 'error' ? (
          <ErrorState message={errorMessage ?? 'Could not load times.'} onRetry={onRetry} />
        ) : (
          <Timeline grouped={grouped} selectedIds={selectedIds} onPick={onPick} loading={state === 'loading'} revealKey={revealKey} />
        )}
        {noneOpen ? (
          <Text variant="label" color={colors.textMuted} style={styles.mtSm}>
            No open sessions on this day. Try another date.
          </Text>
        ) : null}
        <Text variant="caption" color={colors.textMuted} style={styles.mtSm}>
          Times shown in Dhaka time. Slots after 12 AM fall on the next calendar day.
        </Text>
      </Card>

      {/* Rules accordion */}
      <Animated.View layout={LinearTransition.duration(200)}>
        <Card padded={false}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: rulesOpen }}
            onPress={() => setRulesOpen((o) => !o)}
            style={styles.accordionHead}>
            <FileText size={22} color={colors.ink} strokeWidth={1.6} />
            <Text variant="body" style={styles.flex}>
              Venue rules & cancellation
            </Text>
            <ChevronDown size={20} color={colors.ink} style={rulesOpen ? styles.flip : undefined} />
          </Pressable>
          {rulesOpen && v ? (
            <Animated.View entering={FadeIn.duration(180)} style={styles.accordionBody}>
              {v.rules.map((r) => (
                <View key={r} style={styles.ruleRow}>
                  <CircleCheck size={16} color={colors.limeText} />
                  <Text variant="label" color={colors.textMuted} style={styles.flex}>
                    {r}
                  </Text>
                </View>
              ))}
              <Divider style={styles.divider} />
              <Text variant="labelStrong">Cancellation</Text>
              <Text variant="label" color={colors.textMuted}>
                {v.cancellationPolicy}
              </Text>
            </Animated.View>
          ) : null}
        </Card>
      </Animated.View>
    </>
  );
});

/** Time picker grouped by part of day, with a vertical timeline on the left. */
const Timeline = memo(function Timeline({
  grouped,
  selectedIds,
  onPick,
  loading,
  revealKey,
}: {
  grouped: Record<DayPart, Slot[]>;
  selectedIds: Set<string>;
  onPick: (s: Slot) => void;
  loading: boolean;
  revealKey: string | null;
}) {
  // Lazy first paint: the first screenful mounts now, the rest on the next frame.
  const [limit, setLimit] = useState(FIRST_BATCH);
  useEffect(() => {
    const r = requestAnimationFrame(() => setLimit(Infinity));
    return () => cancelAnimationFrame(r);
  }, []);
  // Each new day's times "print" onto the tickets with a short stagger (UI thread).
  const reveal = useSharedValue(0);
  useEffect(() => {
    if (!revealKey) return;
    reveal.set(0);
    reveal.set(withTiming(1, { duration: 520, easing: Easing.out(Easing.cubic) }));
  }, [revealKey, reveal]);
  // One pulse clock for every placeholder, running only while a day is loading.
  const pulse = useSharedValue(1);
  useEffect(() => {
    if (!loading) return void cancelAnimation(pulse);
    pulse.set(withRepeat(withSequence(withTiming(0, { duration: 650 }), withTiming(1, { duration: 650 })), -1));
    return () => cancelAnimation(pulse);
  }, [loading, pulse]);
  const parts = PARTS.filter((p) => grouped[p.key].length);
  // Two sessions a row; three on a tablet.
  const across = useWindowDimensions().width >= 600 ? 3 : 2;
  const cell = across === 3 ? styles.slotCell3 : styles.slotCell;
  let n = 0;
  return (
    <View>
      {parts.map((p, i) => {
        const active = !loading && grouped[p.key].some((s) => selectedIds.has(s.id));
        const first = i === 0;
        const last = i === parts.length - 1;
        return (
          <View key={p.key} style={styles.partRow}>
            {/* Narrow rail: one continuous line, the period's icon + name sit on it (line breaks around them). */}
            <View style={styles.rail}>
              <View style={[styles.railLine, first && styles.railFirst, last && styles.railLast]} />
              <View style={styles.partLabel}>
                <p.icon size={20} color={active ? colors.limeText : colors.ink} strokeWidth={1.6} />
                <Text variant="caption" color={active ? colors.limeText : colors.textMuted} style={styles.partText}>
                  {p.label}
                </Text>
              </View>
            </View>
            <View style={styles.slotGrid}>
              {grouped[p.key].map((s) => {
                const index = n++;
                if (index >= limit) return <View key={s.start} style={[cell, styles.slotSpacer]} />;
                return (
                  // Keyed by time of day, not slot id: switching dates updates these tickets in
                  // place instead of tearing down and re-measuring every SVG.
                  <View key={s.start} style={cell}>
                    <SlotTicket
                      slot={s}
                      selected={selectedIds.has(s.id)}
                      onPress={onPick}
                      loading={loading}
                      reveal={reveal}
                      index={index}
                    />
                  </View>
                );
              })}
              {Array.from({ length: (across - (grouped[p.key].length % across)) % across }, (_, k) => (
                <View key={`gap${k}`} style={cell} />
              ))}
            </View>
          </View>
        );
      })}
    </View>
  );
});

/** A turf that closes when it opens never closes: "Daily, 6:00 AM – 6:00 AM" reads as a mistake. */
const hoursText = (h: string) => (/^Daily, (.+) – \1$/.test(h) ? 'Open 24 hours, every day' : h);

const DetailsTab = memo(function DetailsTab({ v, onDirections }: { v: VenueDetail; onDirections: () => void }) {
  return (
    <View style={styles.gap}>
      <Card style={styles.gapSm}>
        <Text variant="title">About</Text>
        <Text variant="body" color={colors.textMuted}>
          {v.about}
        </Text>
        <View style={[styles.row, styles.mtSm]}>
          <CalendarDays size={18} color={colors.ink} strokeWidth={1.8} />
          <Text variant="label">{hoursText(v.openingHours)}</Text>
        </View>
      </Card>
      <Card style={styles.gapSm}>
        <Text variant="title">Amenities</Text>
        <View style={styles.amenityGrid}>
          {v.amenities.map((a) => {
            const Icon = AMENITY_ICON[a] ?? CircleCheck;
            return (
              <View key={a} style={styles.amenity}>
                <Icon size={18} color={colors.ink} strokeWidth={1.7} />
                <Text variant="label">{a}</Text>
              </View>
            );
          })}
        </View>
      </Card>
      <Card style={styles.locCard}>
        <View style={styles.locIcon}>
          <MapPin size={22} color={colors.ink} strokeWidth={2} />
        </View>
        <View style={styles.flex}>
          <Text variant="labelStrong">Location</Text>
          <Text variant="label" color={colors.textMuted}>
            {v.address}
          </Text>
        </View>
        <Button label="Directions" icon={PinDrop} variant="outline" small onPress={onDirections} />
      </Card>
    </View>
  );
});

/**
 * What a shared turf looks like in WhatsApp, Messenger, Facebook…: a short, tidy message with the
 * turf's own link on its last line. The link (turfsides.com/CODE) carries the preview card: photo,
 * name, area, price and turf ID.
 */
function shareContent(v: VenueDetail) {
  const start = startingPriceOf(v);
  const place = [v.area, v.city].filter(Boolean).join(', ');
  const lines = [
    `${SPORT_EMOJI[sportsOf(v)[0]]} ${v.name}`,
    `📍 ${place}`,
    [
      sportsOf(v).map((s) => (s === 'football' && footballFormats(v).length ? `Football ${footballFormats(v).join(' / ')}` : SPORT_LABEL[s])).join(' · '),
      `from ${formatTaka(start.amount)}/${priceUnit(start)}`,
      v.rating && v.reviewCount ? `★ ${v.rating.toFixed(1)}` : null,
    ]
      .filter(Boolean)
      .join(' · '),
    '',
    v.shareUrl ? `Book it on TurfSides 👉 ${v.shareUrl}` : 'Book it on TurfSides.',
  ];
  // The link only in the message (passing it separately as well shows it twice in WhatsApp on iPhone).
  return { message: lines.join('\n'), title: v.name };
}

/** "Turf ID TS-5356" with one-tap copy (owners and support quote it). */
function TurfId({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(t);
  }, [copied]);
  const copy = () => {
    Clipboard.setStringAsync(value)
      .then(() => {
        haptic.success();
        setCopied(true);
      })
      .catch(() => {});
  };
  return (
    <View style={styles.metaRow}>
      <IdCard size={16} color={colors.textMuted} strokeWidth={1.7} />
      <Text variant="body" color={colors.textMuted} style={styles.address}>
        ID:{' '}
        <Text variant="bodyStrong" color={colors.text} selectable>
          {value}
        </Text>
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={copied ? 'Turf ID copied' : `Copy turf ID ${value}`}
        onPress={copy}
        hitSlop={12}
        style={({ pressed }) => [styles.copyIcon, pressed && styles.copyPressed]}>
        {copied ? (
          <Check size={16} color={colors.limeText} strokeWidth={2.6} />
        ) : (
          <Copy size={16} color={colors.textMuted} strokeWidth={1.8} />
        )}
      </Pressable>
    </View>
  );
}

/** Ask for an opponent at this turf before booking: Games ▸ Host with the turf already picked. */
function OpenChallenge({ id }: { id: string }) {
  return (
    <PressableScale
      scaleTo={0.985}
      accessibilityRole="button"
      onPress={() => router.push({ pathname: '/challenge/new', params: { turf: id } })}
      style={styles.challenge}>
      <View style={styles.challengeIcon}>
        <Swords size={22} color={colors.charcoal} strokeWidth={2} />
      </View>
      <View style={styles.flex}>
        <Text variant="title" color={colors.textOnDark}>
          Open a challenge
        </Text>
        <Text variant="label" color={colors.textOnDarkMuted}>
          Find a team to play here first, then book the slot.
        </Text>
      </View>
      <ChevronRight size={20} color={colors.textOnDarkMuted} strokeWidth={2} />
    </PressableScale>
  );
}

const styles = createStyles(() => ({
  placeholderCard: {
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: space[4],
    gap: space[4],
  },
  placeholderBar: { height: 18, borderRadius: radius.sm, backgroundColor: colors.surfaceMuted },
  placeholderRow: { flexDirection: 'row', gap: space[3] },
  placeholderChip: { width: 56, height: 66, borderRadius: radius.md, backgroundColor: colors.surfaceMuted },
  placeholderTicket: { flex: 1, height: 64, borderRadius: radius.md, backgroundColor: colors.surfaceMuted },
  root: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space[2] },
  gap: { gap: space[3] },
  gapSm: { gap: space[2] },
  mtSm: { marginTop: space[3] },
  mtLg: { marginTop: space[5] },

  hero: { backgroundColor: colors.surfaceMuted },
  // The photo is cut at the bottom only (the page below is see-through); the iOS pull-down stretch can grow upward.
  heroClip: { position: 'absolute', left: 0, right: 0, top: -1200, bottom: 0, overflow: 'hidden' },
  heroPhoto: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  stickyBar: { paddingHorizontal: gutter, paddingBottom: space[2] },
  heroBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space[3], paddingTop: space[2] },
  barTitle: { flex: 1 },
  barName: { fontSize: 15.5, lineHeight: 19 },
  errorBar: { alignItems: 'flex-start', paddingBottom: space[6] },
  counter: {
    position: 'absolute',
    right: space[5],
    bottom: SHEET_OVERLAP + space[3],
    backgroundColor: 'rgba(22,27,29,0.32)',
    borderRadius: radius.pill,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.3)',
    paddingHorizontal: space[3],
    height: 26,
    justifyContent: 'center',
  },

  body: {
    marginTop: -SHEET_OVERLAP,
    paddingHorizontal: gutter,
    paddingTop: space[6],
    gap: space[4],
  },
  edge: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: SHEET_OVERLAP,
    borderTopLeftRadius: SHEET_OVERLAP,
    borderTopRightRadius: SHEET_OVERLAP,
    backgroundColor: colors.bg,
    overflow: 'hidden',
  },
  edgeStripes: { position: 'absolute', top: 0, left: 0, right: 0 },
  titleBlock: { gap: space[2] },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: space[3] },
  ratingBox: { flexDirection: 'row', alignItems: 'center', gap: 5, flexShrink: 0 },
  ratingNum: { fontSize: 15, lineHeight: 19 },
  fromPrice: { fontFamily: font.semibold, fontSize: 14.5, lineHeight: 18, color: colors.ink },
  meta: { gap: 6, marginTop: space[1] },
  paused: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space[3],
    padding: space[4],
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.warningLine,
    backgroundColor: colors.warningSoft,
  },
  pausedNote: { marginTop: 2, fontSize: 13.5, lineHeight: 19 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: space[2], minHeight: 22 },
  // The address can run to two or three lines: pin and Map link stay on the first line.
  metaRowTop: { alignItems: 'flex-start' },
  metaIconTop: { marginTop: 1 },
  name: { fontFamily: font.semibold, fontSize: 21, lineHeight: 26, letterSpacing: -0.4 },
  address: { fontSize: 13.5, lineHeight: 18, flexShrink: 1 },
  dateNum: { fontSize: 16, lineHeight: 20 },
  mapLink: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingLeft: space[2] },
  copyIcon: { padding: 2, marginLeft: 2 },
  copyPressed: { opacity: 0.5 },

  challenge: { flexDirection: 'row', alignItems: 'center', gap: space[3], padding: space[4], borderRadius: radius.lg, backgroundColor: colors.inverse },
  challengeIcon: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.lime, alignItems: 'center', justifyContent: 'center' },
  strip: { flexDirection: 'row', paddingVertical: space[4] },
  // equal columns, equal inner padding: long labels wrap instead of touching the dividers
  stripItem: { flex: 1, flexBasis: 0, alignItems: 'center', gap: 6, paddingHorizontal: space[2] },
  stripFew: { alignSelf: 'flex-start', paddingVertical: space[3] },
  stripItemFew: { flex: 0, flexBasis: 'auto', minWidth: 96, maxWidth: 160, paddingHorizontal: space[4] },
  stripLabel: { fontSize: 11.5, lineHeight: 14 },
  stripDivider: { borderLeftWidth: 1, borderLeftColor: colors.border },

  tabs: { flexDirection: 'row', gap: space[6], borderBottomWidth: 1, borderBottomColor: colors.border, marginTop: space[1] },
  tab: { paddingTop: space[2], paddingBottom: space[2] + 3, alignItems: 'flex-start' },
  tabLine: { position: 'absolute', left: 0, bottom: -1, height: 3, borderRadius: 2, backgroundColor: colors.lime },
  hidden: { display: 'none' },
  slotSpacer: { height: 88 },

  bookCard: { paddingVertical: space[4], paddingHorizontal: space[3] },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: space[3] },
  monthBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36 },
  dates: { gap: space[2] },
  date: {
    width: 66,
    height: 72,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    borderWidth: 1,
    borderColor: colors.border,
  },
  dateOn: { backgroundColor: colors.lime, borderColor: colors.lime },

  skeletonGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2], justifyContent: 'space-between' },
  partRow: { flexDirection: 'row' },
  rail: { width: 62, alignItems: 'center', justifyContent: 'center', marginRight: space[2], paddingBottom: space[2] },
  railLine: { position: 'absolute', top: 0, bottom: 0, width: StyleSheet.hairlineWidth * 2, backgroundColor: colors.border },
  railFirst: { top: space[2] },
  railLast: { bottom: space[4] },
  // Card-coloured backing so the line visibly breaks around the icon and name.
  partLabel: { alignItems: 'center', gap: 4, paddingVertical: space[2], backgroundColor: colors.surface },
  partText: { fontSize: 11.5, lineHeight: 14 },
  // No negative margins: Android clips anything that pokes outside its parent (that cut the tickets' right borders).
  slotGrid: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingBottom: space[2] },
  slotCell: { flexBasis: '40%', flexGrow: 1 },
  slotCell3: { flexBasis: '30%', flexGrow: 1 },

  accordionHead: { flexDirection: 'row', alignItems: 'center', gap: space[3], paddingHorizontal: space[4], minHeight: 60 },
  accordionBody: { paddingHorizontal: space[4], paddingBottom: space[4], gap: space[2] },
  ruleRow: { flexDirection: 'row', alignItems: 'center', gap: space[2] },
  flip: { transform: [{ rotate: '180deg' }] },
  divider: { marginVertical: space[2] },

  amenityGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  amenity: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.bg,
    borderRadius: radius.pill,
    paddingHorizontal: space[3],
    height: 36,
  },
  locCard: { flexDirection: 'row', alignItems: 'center', gap: space[3] },
  locIcon: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.limeSoft, alignItems: 'center', justifyContent: 'center' },

  summary: { flexDirection: 'row', gap: space[5], alignItems: 'center' },
  summaryLeft: { alignItems: 'center', gap: 4 },
  bigRating: { fontSize: 34, lineHeight: 38 },
  histRow: { flexDirection: 'row', alignItems: 'center', gap: space[2], height: 18 },
  histLabel: { width: 10 },
  histTrack: { flex: 1, height: 6, borderRadius: 3, backgroundColor: colors.surfaceMuted, overflow: 'hidden' },
  histFill: { height: '100%', backgroundColor: '#F5B301', borderRadius: 3 },

  priceWrap: { position: 'absolute' },
  priceBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.inverse,
    borderRadius: radius.pill,
    paddingLeft: space[5],
    paddingRight: 8,
    minHeight: 68,
    paddingVertical: 8,
    gap: space[3],
  },
  priceText: { flex: 1, gap: 3 },
  price: { fontSize: 18, lineHeight: 22 },
  was: { textDecorationLine: 'line-through' },
  offerTag: { backgroundColor: colors.lime, borderRadius: radius.pill, paddingHorizontal: space[2], paddingVertical: 2 },
  continue: { minWidth: 120, height: 52, paddingHorizontal: space[4] },
}));
