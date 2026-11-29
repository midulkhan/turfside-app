import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { Check, Copy, ExternalLink } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, Linking, Pressable, View } from 'react-native';

import { useBookingPause } from '@/api/queries';
import type { Venue } from '@/api/types';
import { Badge, Button, Card, Field, Sheet, T } from '@/ui/kit';
import { Switch } from '@/ui/switch';
import { useTheme } from '@/ui/theme';

export const STATUS: Record<Venue['status'], { label: string; tone: 'neutral' | 'success' | 'warning' | 'danger' }> = {
  draft: { label: 'Draft', tone: 'neutral' },
  published: { label: 'Live in the app', tone: 'success' },
  pending: { label: 'Pending', tone: 'warning' },
  suspended: { label: 'Suspended', tone: 'danger' },
};
export const StatusBadge = ({ status }: { status: Venue['status'] }) => <Badge label={STATUS[status].label} tone={STATUS[status].tone} />;

const PRESETS = ['Closed for pitch maintenance. Back soon.', 'Closed today because of rain.', 'Booked for a private event.', 'Closed for Eid holidays.'];

/** "Accepting bookings": takes effect at once (not part of Save). Turning it off asks for a notice. */
export function AcceptingBookings({ v }: { v: Venue }) {
  const { c } = useTheme();
  const pause = useBookingPause();
  const [asking, setAsking] = useState(false);
  const [notice, setNotice] = useState(PRESETS[0]!);
  const [custom, setCustom] = useState('');
  const accepting = !v.bookingPaused;
  const set = (paused: boolean, text?: string) =>
    pause.mutate({ id: v.id, paused, notice: text }, { onSuccess: () => setAsking(false), onError: (e) => Alert.alert('Couldn’t change it', e.message) });

  return (
    <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <View style={{ flex: 1 }}>
        <T weight="semibold">Accepting bookings</T>
        <T size={12} color={accepting ? c.dim : c.orange}>
          {accepting ? 'Open in the app' : (v.bookingNotice ?? 'Paused. Players see every session as unavailable.')}
        </T>
      </View>
      <Switch accessibilityLabel="Accepting bookings" value={accepting} disabled={pause.isPending} onValueChange={(on) => (on ? set(false) : setAsking(true))} />

      <Sheet visible={asking} onClose={() => setAsking(false)} title="Pause bookings?">
        <T color={c.dim}>Existing bookings stay. Players see this note on your turf and can’t book until you turn bookings back on. This takes effect at once.</T>
        <View style={{ gap: 8 }}>
          {PRESETS.map((p) => {
            const on = notice === p && !custom;
            return (
              <Pressable
                key={p}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                onPress={() => {
                  setNotice(p);
                  setCustom('');
                }}
                style={{ minHeight: 46, borderRadius: 12, borderWidth: 1, borderColor: on ? c.limeLine : c.line, backgroundColor: on ? c.limeSoft : c.card, paddingHorizontal: 12, justifyContent: 'center' }}
              >
                <T size={14}>{p}</T>
              </Pressable>
            );
          })}
          <Field label="Or write your own" value={custom} onChangeText={setCustom} maxLength={200} placeholder="Closed until Friday." />
        </View>
        <Button kind="danger" label="Pause bookings" loading={pause.isPending} onPress={() => set(true, custom.trim() || notice)} />
      </Sheet>
    </Card>
  );
}

/** TURF ID and SHARE LINK, with copy and open. */
export function TurfLink({ v }: { v: Venue }) {
  const { c } = useTheme();
  const link = v.shareUrl ?? (v.shortCode ? `https://turfsides.com/${v.shortCode}` : null);
  if (!v.ref && !link) return null;
  return (
    <Card style={{ gap: 12 }}>
      {v.ref ? <LinkRow label="TURF ID" value={v.ref} /> : null}
      {link ? <LinkRow label="SHARE LINK" value={link.replace(/^https?:\/\//, '')} copyValue={link} open={link} /> : null}
      <T size={12} color={c.dim}>
        Works once the turf is published. Until then the link shows “not active”.
      </T>
    </Card>
  );
}

function LinkRow({ label, value, copyValue, open }: { label: string; value: string; copyValue?: string; open?: string }) {
  const { c } = useTheme();
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void Clipboard.setStringAsync(copyValue ?? value);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <View style={{ flex: 1 }}>
        <T size={11} weight="semibold" color={c.dim} style={{ letterSpacing: 0.6 }}>
          {label}
        </T>
        <T size={15} weight="semibold" numberOfLines={1} selectable>
          {value}
        </T>
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel={`Copy ${label.toLowerCase()}`} onPress={copy} hitSlop={6} style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: c.chip, alignItems: 'center', justifyContent: 'center' }}>
        {copied ? <Check size={17} color={c.success} /> : <Copy size={16} color={c.text} />}
      </Pressable>
      {open ? (
        <Pressable accessibilityRole="link" accessibilityLabel="Open share link" onPress={() => void Linking.openURL(open)} hitSlop={6} style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: c.chip, alignItems: 'center', justifyContent: 'center' }}>
          <ExternalLink size={16} color={c.text} />
        </Pressable>
      ) : null}
    </View>
  );
}
