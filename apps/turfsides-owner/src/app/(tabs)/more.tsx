import * as Clipboard from 'expo-clipboard';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import {
  ChartColumn,
  Contact,
  CalendarX,
  ChevronRight,
  CircleHelp,
  Copy,
  FileText,
  LogOut,
  MapPin,
  Settings,
  ShoppingBag,
  Star,
  TicketPercent,
  Trophy,
  Users,
} from 'lucide-react-native';
import { useState } from 'react';
import { Alert, Pressable, ScrollView, View } from 'react-native';
import { SvgXml } from 'react-native-svg';

import { useBlocks, useBookingPause, useIsStaff, useReviews, useRole, useTournaments } from '@/api/queries';
import { useSession } from '@/api/session';
import type { Venue } from '@/api/types';
import { useVenue } from '@/api/venue';
import { addDays, initials, todayDhaka } from '@/lib/format';
import { openSupport } from '@/lib/support';
import { Avatar, Button, Card, Field, MenuGroup, MenuRow, Sheet, T } from '@/ui/kit';
import { TS_MARK_SVG } from '@/ui/logo-svg';
import { useSide, useWide } from '@/ui/page';
import { AppHeader } from '@/ui/parts';
import { Switch } from '@/ui/switch';
import { useTheme } from '@/ui/theme';

const PRESETS = [
  'Closed for pitch maintenance. Back soon.',
  'Closed today because of rain.',
  'Booked for a private event.',
  'Closed for Eid holidays.',
];

export default function More() {
  const { c, dark } = useTheme();
  const { user, signOut } = useSession();
  const { venues, venue } = useVenue();
  const today = todayDhaka();
  const blocks = useBlocks(venue?.id, today, addDays(today, 120));
  const tours = useTournaments(venue?.id);
  const reviews = useReviews(venue?.id);
  const reviewCount = reviews.data?.distribution.reduce((n, d) => n + d.count, 0) ?? 0;
  const role = useRole().data;
  const staff = useIsStaff();
  const wide = useWide(); // the title row stays put
  const side = useSide(); // the menu at the left has the rest

  const live = venues.filter((v) => v.status === 'published').length;
  const running = (tours.data ?? []).find((t) => t.status === 'published' || t.status === 'closed');
  const upcomingClosures = blocks.data?.length ?? 0;

  const header = <AppHeader eyebrow="Your account and turfs" title={side ? 'Account' : 'More'} allTurfs={false} />;

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      {wide ? header : null}
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 32 }}>
        {wide ? null : header}
        <View style={{ paddingHorizontal: 16, gap: 18 }}>
          <Pressable accessibilityRole="button" onPress={() => router.push('/profile')}>
            <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Avatar text={initials(user?.name ?? '')} uri={user?.avatarUrl} size={48} tone="lime" />
              <View style={{ flex: 1 }}>
                <T size={17} weight="semibold">
                  {user?.name}
                </T>
                <T size={13} color={c.dim}>
                  {role?.role === 'staff' ? (
                    `${staff ? 'Staff' : 'Full access'} at ${role.owner.name}`
                  ) : (
                    <>
                      TurfSides Partner · {venues.length} turf{venues.length === 1 ? '' : 's'}
                      {venues.length ? (live === venues.length ? (venues.length === 1 ? ', live' : ', all live') : `, ${live} live`) : ''}
                    </>
                  )}
                </T>
              </View>
              <ChevronRight size={18} color={c.dim} />
            </Card>
          </Pressable>

          {venue && !staff ? <TurfCard v={venue} /> : null}

          {staff || side ? null : (
            <MenuGroup title="Your turf">
              <MenuRow icon={<MapPin size={18} color={c.text} />} label="Turfs, sessions & prices" onPress={() => router.push('/turfs')} />
              <MenuRow
                icon={<CalendarX size={18} color={c.text} />}
                label="Closures"
                sub={upcomingClosures ? `${upcomingClosures} upcoming` : 'None upcoming'}
                onPress={() => router.push('/closures')}
              />
              <MenuRow icon={<ShoppingBag size={18} color={c.text} />} label="Extras" sub="Bibs, ball, water" onPress={() => router.push('/addons')} last />
            </MenuGroup>
          )}

          {side ? null : (
          <MenuGroup title="Customers">
            {staff ? null : <MenuRow icon={<Contact size={18} color={c.text} />} label="Customers" sub="Regulars, notes" onPress={() => router.push('/customers')} />}
            <MenuRow
              icon={<Star size={18} color={c.text} />}
              label="Reviews"
              sub={venue && venue.reviewCount ? `★ ${venue.rating.toFixed(1)} · ${venue.reviewCount}` : reviewCount ? `${reviewCount}` : undefined}
              onPress={() => router.push('/reviews')}
              last={staff}
            />
            {staff ? null : (
              <>
                <MenuRow icon={<TicketPercent size={18} color={c.text} />} label="Discounts" sub="Offers and promo codes" onPress={() => router.push('/promos')} />
                <MenuRow
                  icon={<Trophy size={18} color={c.text} />}
                  label="Tournaments"
                  sub={running ? `${running.title} · ${running.teams}/${running.maxTeams} teams` : undefined}
                  onPress={() => router.push('/tournaments')}
                  last
                />
              </>
            )}
          </MenuGroup>
          )}

          {staff || side ? null : (
            <MenuGroup title="Business">
              <MenuRow icon={<ChartColumn size={18} color={c.text} />} label="Reports" sub="Daily summary, stats" onPress={() => router.push('/reports')} last={role?.role !== 'owner'} />
              {role?.role === 'owner' ? <MenuRow icon={<Users size={18} color={c.text} />} label="Staff" sub="Who can use the app" onPress={() => router.push('/staff')} last /> : null}
            </MenuGroup>
          )}

          <MenuGroup title="App">
            <MenuRow icon={<Settings size={18} color={c.text} />} label="Settings" sub={staff ? 'Dark mode' : 'Dark mode, reminders'} onPress={() => router.push('/settings')} />
            <MenuRow icon={<CircleHelp size={18} color={c.text} />} label="Help & support" sub="WhatsApp" onPress={openSupport} />
            <MenuRow icon={<FileText size={18} color={c.text} />} label="Terms & policies" onPress={() => router.push('/legal')} last />
          </MenuGroup>

          <Button
            kind="outline"
            label="Sign out"
            icon={(fg) => <LogOut size={17} color={fg} />}
            onPress={() =>
              Alert.alert('Sign out?', 'You’ll need a code from your email to sign in again.', [
                { text: 'Stay signed in', style: 'cancel' },
                { text: 'Sign out', style: 'destructive', onPress: () => void signOut() },
              ])
            }
          />

          <View style={{ alignItems: 'center', gap: 8, paddingTop: 8 }}>
            <SvgXml xml={dark ? TS_MARK_SVG.replace('#161B1D', '#F2F4F1') : TS_MARK_SVG} width={33} height={22} />
            <T size={12} color={c.dim} align="center">
              TurfSides Partner · Version {Constants.expoConfig?.version ?? ''}
            </T>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

/** The selected turf: ID, share link and the Accepting bookings switch. */
function TurfCard({ v }: { v: Venue }) {
  const { c } = useTheme();
  const pause = useBookingPause();
  const [asking, setAsking] = useState(false);
  const [notice, setNotice] = useState(PRESETS[0]!);
  const [custom, setCustom] = useState('');
  const accepting = !v.bookingPaused;
  const [copied, setCopied] = useState(false);
  const copyLink = () =>
    void Clipboard.setStringAsync(v.shareUrl!).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    });

  const set = (paused: boolean, text?: string) =>
    pause.mutate(
      { id: v.id, paused, notice: text },
      { onSuccess: () => setAsking(false), onError: (e) => Alert.alert('Couldn’t change it', e.message) },
    );

  return (
    <Card style={{ gap: 12 }}>
      <View>
        <T size={16} weight="semibold">
          {v.name}
        </T>
        {v.ref || v.shareUrl ? (
          <Pressable
            accessibilityRole="button"
            accessibilityHint="Copies the share link"
            disabled={!v.shareUrl}
            onPress={copyLink}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40 }}>
            <T size={13} color={c.dim} style={{ flexShrink: 1 }}>
              {[v.ref, v.shareUrl?.replace(/^https?:\/\//, '')].filter(Boolean).join(' · ')}
            </T>
            {v.shareUrl ? <Copy size={14} color={copied ? c.limeText : c.dim} /> : null}
            {copied ? (
              <T size={13} weight="semibold" color={c.limeText}>
                Link copied
              </T>
            ) : null}
          </Pressable>
        ) : null}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ flex: 1 }}>
          <T weight="semibold">Accepting bookings</T>
          <T size={12} color={accepting ? c.dim : c.orange}>
            {accepting
              ? 'Players can book open sessions in the app.'
              : (v.bookingNotice ?? 'Paused. Players see every session as unavailable.')}
          </T>
        </View>
        <Switch
          accessibilityLabel="Accepting bookings"
          value={accepting}
          disabled={pause.isPending}
          onValueChange={(on) => (on ? set(false) : setAsking(true))}
        />
      </View>

      <Sheet visible={asking} onClose={() => setAsking(false)} title="Pause bookings?">
        <T color={c.dim}>Existing bookings stay. Players see this note on your turf and can’t book until you turn bookings back on.</T>
        <View style={{ gap: 8 }}>
          {PRESETS.map((p) => (
            <Pressable
              key={p}
              accessibilityRole="radio"
              accessibilityState={{ checked: notice === p && !custom }}
              onPress={() => {
                setNotice(p);
                setCustom('');
              }}
              style={{
                minHeight: 46,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: notice === p && !custom ? c.limeLine : c.line,
                backgroundColor: notice === p && !custom ? c.limeSoft : c.card,
                paddingHorizontal: 12,
                justifyContent: 'center',
              }}>
              <T size={14}>{p}</T>
            </Pressable>
          ))}
          <Field label="Or write your own" value={custom} onChangeText={setCustom} maxLength={160} placeholder="Closed until Friday." />
        </View>
        <Button kind="danger" label="Pause bookings" loading={pause.isPending} onPress={() => set(true, custom.trim() || notice)} />
      </Sheet>
    </Card>
  );
}
