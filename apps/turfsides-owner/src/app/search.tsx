import { useQuery } from '@tanstack/react-query';
import { router, type Href } from 'expo-router';
import { ChevronLeft, FileText, MapPin, Search as SearchIcon, Trophy, X } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import * as api from '@/api/client';
import { useIsStaff, useTournaments } from '@/api/queries';
import { useVenue } from '@/api/venue';
import { Empty, ErrorNote, Loading, T } from '@/ui/kit';
import { BookingRow } from '@/ui/parts';
import { font, useTheme } from '@/ui/theme';

/** Pages you can jump to, found by name or by related words (like the website's search). */
/** owner: true = owner only (staff can't use it, so Search doesn't offer it to them). */
const PAGES: { label: string; href: Href; words: string; owner?: boolean }[] = [
  { label: 'Add a turf', href: { pathname: '/turf/[id]', params: { id: 'new' } }, words: 'new turf listing create', owner: true },
  { label: 'Turfs, sessions & prices', href: '/turfs', words: 'turf prices sessions photos facilities rules edit', owner: true },
  { label: 'New tournament', href: '/tournament/edit', words: 'tournament cup league create', owner: true },
  { label: 'Closures', href: '/closures', words: 'close closed maintenance holiday block', owner: true },
  { label: 'Close time', href: '/close-time', words: 'close closed block maintenance', owner: true },
  { label: 'Walk-in booking', href: '/walkin', words: 'walk-in phone booking counter' },
  { label: 'Day sheet', href: '/today', words: 'schedule today day sheet sessions' },
  { label: 'Payout history', href: '/payouts', words: 'payouts money earnings paid', owner: true },
  { label: 'Reviews', href: '/reviews', words: 'reviews rating stars' },
  { label: 'Notifications', href: '/notifications', words: 'notifications inbox alerts' },
  { label: 'Profile & security', href: '/profile', words: 'profile security phone photo devices account sign in' },
  { label: 'Settings', href: '/settings', words: 'settings dark mode appearance theme' },
];

export default function Search() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { venues, filterId } = useVenue();
  const tours = useTournaments();
  const staff = useIsStaff();
  const mine = useMemo(() => PAGES.filter((p) => !(staff && p.owner)), [staff]);
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 250);
    return () => clearTimeout(t);
  }, [text]);

  const bookings = useQuery({
    queryKey: ['live', 'bookings', 'search', q, filterId ?? 'all'],
    queryFn: ({ signal }) => api.bookings({ q, venueId: filterId, sort: 'day_desc', limit: 6 }, signal),
    enabled: q.length >= 2,
  });
  const lc = q.toLowerCase();
  // Turfs open the editor: owners only.
  const turfs = useMemo(
    () => (lc && !staff ? venues.filter((v) => `${v.name} ${v.area} ${v.ref ?? ''}`.toLowerCase().includes(lc)) : []),
    [venues, lc, staff],
  );
  const cups = useMemo(() => (lc ? (tours.data ?? []).filter((t) => t.title.toLowerCase().includes(lc)) : []), [tours.data, lc]);
  const pages = useMemo(() => (lc ? mine.filter((p) => `${p.label} ${p.words}`.toLowerCase().includes(lc)) : mine.slice(0, 6)), [lc, mine]);
  const nothing = q.length >= 2 && !bookings.isPending && !bookings.data?.items.length && !turfs.length && !cups.length && !pages.length;

  return (
    <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: insets.top + 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingBottom: 10 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={() => router.back()}
          style={{ width: 40, height: 44, justifyContent: 'center' }}>
          <ChevronLeft size={24} color={c.text} />
        </Pressable>
        <View
          style={{
            flex: 1,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            minHeight: 46,
            borderRadius: 14,
            borderWidth: 1,
            borderColor: c.line,
            backgroundColor: c.card,
            paddingHorizontal: 12,
          }}>
          <SearchIcon size={18} color={c.dim} />
          <TextInput
            value={text}
            onChangeText={setText}
            autoFocus
            placeholder="Search bookings, turfs…"
            placeholderTextColor={c.subtle}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            accessibilityLabel="Search"
            style={{ flex: 1, fontFamily: font.regular, fontSize: 15, color: c.text, minHeight: 44 }}
          />
          {text ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Clear" hitSlop={8} onPress={() => setText('')}>
              <X size={18} color={c.dim} />
            </Pressable>
          ) : null}
        </View>
      </View>

      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 24, gap: 8 }}
        keyboardShouldPersistTaps="handled">
        {q.length >= 2 ? (
          <>
            <Group title="Bookings" />
            {bookings.isPending ? (
              <Loading />
            ) : bookings.error && !bookings.data ? (
              <ErrorNote error={bookings.error} onRetry={() => void bookings.refetch()} />
            ) : bookings.data?.items.length ? (
              bookings.data.items.map((b) => <BookingRow key={b.id} b={b} showDay showVenue={venues.length > 1} />)
            ) : (
              <T size={13} color={c.dim}>
                No bookings match. Try a name, phone number or booking code.
              </T>
            )}
          </>
        ) : null}
        {turfs.length ? <Group title="Turfs" /> : null}
        {turfs.map((v) => (
          <Item
            key={v.id}
            icon={<MapPin size={17} color={c.text} />}
            label={v.name}
            sub={`${v.ref ? `${v.ref} · ` : ''}${v.area}`}
            onPress={() => router.push({ pathname: '/turf/[id]', params: { id: v.id } } as Href)}
          />
        ))}
        {cups.length ? <Group title="Tournaments" /> : null}
        {cups.map((t) => (
          <Item
            key={t.id}
            icon={<Trophy size={17} color={c.text} />}
            label={t.title}
            sub={t.venue.name}
            onPress={() => router.push({ pathname: '/tournament/[id]', params: { id: t.id } } as Href)}
          />
        ))}
        {pages.length ? <Group title={lc ? 'Pages' : 'Go to'} /> : null}
        {pages.map((p) => (
          <Item key={p.label} icon={<FileText size={17} color={c.text} />} label={p.label} onPress={() => router.push(p.href)} />
        ))}
        {nothing ? <Empty title="Nothing found" body="Try a customer’s name, phone number, booking code, turf or tournament." /> : null}
      </ScrollView>
    </View>
  );
}

function Group({ title }: { title: string }) {
  const { c } = useTheme();
  return (
    <T size={12} weight="semibold" color={c.dim} style={{ marginTop: 10, letterSpacing: 0.6 }}>
      {title.toUpperCase()}
    </T>
  );
}

function Item({ icon, label, sub, onPress }: { icon: React.ReactNode; label: string; sub?: string; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        minHeight: 52,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: c.line,
        backgroundColor: pressed ? c.muted : c.card,
        paddingHorizontal: 12,
      })}>
      <View style={{ width: 32, height: 32, borderRadius: 10, backgroundColor: c.chip, alignItems: 'center', justifyContent: 'center' }}>
        {icon}
      </View>
      <View style={{ flex: 1 }}>
        <T weight="semibold">{label}</T>
        {sub ? (
          <T size={12} color={c.dim}>
            {sub}
          </T>
        ) : null}
      </View>
    </Pressable>
  );
}
