import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { Check, Copy, ExternalLink } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, Keyboard, Linking, Pressable, View } from 'react-native';

import { useAdvance, useBookingPause } from '@/api/queries';
import type { Venue } from '@/api/types';
import { taka } from '@/lib/format';
import { Badge, Button, Card, Field, Sheet, T } from '@/ui/kit';
import { Chip } from '@/ui/offers';
import { Switch } from '@/ui/switch';
import { useTheme } from '@/ui/theme';

export const STATUS: Record<Venue['status'], { label: string; tone: 'neutral' | 'success' | 'warning' | 'danger' }> = {
  draft: { label: 'Draft', tone: 'neutral' },
  published: { label: 'Live in the app', tone: 'success' },
  pending: { label: 'Pending', tone: 'warning' },
  suspended: { label: 'Suspended', tone: 'danger' },
};
export const StatusBadge = ({ status }: { status: Venue['status'] }) => <Badge label={STATUS[status].label} tone={STATUS[status].tone} />;

const PRESETS = [
  'Closed for pitch maintenance. Back soon.',
  'Closed today because of rain.',
  'Booked for a private event.',
  'Closed for Eid holidays.',
];

/** "Accepting bookings": takes effect at once (not part of Save). Turning it off asks for a notice. */
export function AcceptingBookings({ v }: { v: Venue }) {
  const { c } = useTheme();
  const pause = useBookingPause();
  const [asking, setAsking] = useState(false);
  const [notice, setNotice] = useState(PRESETS[0]!);
  const [custom, setCustom] = useState('');
  const accepting = !v.bookingPaused;
  const set = (paused: boolean, text?: string) =>
    pause.mutate(
      { id: v.id, paused, notice: text },
      { onSuccess: () => setAsking(false), onError: (e) => Alert.alert('Couldn’t change it', e.message) },
    );

  return (
    <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <View style={{ flex: 1 }}>
        <T weight="semibold">Accepting bookings</T>
        <T size={12} color={accepting ? c.dim : c.orange}>
          {accepting ? 'Open in the app' : (v.bookingNotice ?? 'Paused. Players see every session as unavailable.')}
        </T>
      </View>
      <Switch
        accessibilityLabel="Accepting bookings"
        value={accepting}
        disabled={pause.isPending}
        onValueChange={(on) => (on ? set(false) : (Keyboard.dismiss(), setAsking(true)))}
      />

      <Sheet visible={asking} onClose={() => setAsking(false)} title="Pause bookings?">
        <T color={c.dim}>
          Existing bookings stay. Players see this note on your turf and can’t book until you turn bookings back on. This takes effect at
          once.
        </T>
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
                style={{
                  minHeight: 46,
                  borderRadius: 12,
                  borderWidth: 1,
                  borderColor: on ? c.limeLine : c.line,
                  backgroundColor: on ? c.limeSoft : c.card,
                  paddingHorizontal: 12,
                  justifyContent: 'center',
                }}>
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

const ADVANCE_PRESETS = [200, 300, 500, 1000];

/**
 * "Part payment": players may pay a fixed taka per slot in the app and the rest at the turf.
 * Takes effect at once for new checkouts (not part of Save); paid bookings keep what they paid.
 */
export function AdvancePayment({ v }: { v: Venue }) {
  const { c } = useTheme();
  const save = useAdvance();
  const a = v.advance ?? { enabled: true, perSlot: 500 };
  const [editing, setEditing] = useState(false);
  const [amount, setAmount] = useState(String(a.perSlot));
  const n = Number(amount);
  const bad = !/^\d+$/.test(amount) ? 'Enter whole taka.' : n < 100 ? 'At least 100 tk.' : n > 10_000 ? 'At most 10,000 tk.' : null;
  const set = (enabled: boolean, perSlot: number, done?: () => void) =>
    save.mutate({ id: v.id, enabled, perSlot }, { onSuccess: done, onError: (e) => Alert.alert('Couldn’t change it', e.message) });
  const open = () => {
    setAmount(String(a.perSlot));
    Keyboard.dismiss();
    setEditing(true);
  };

  return (
    <Card style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ flex: 1 }}>
          <T weight="semibold">Part payment</T>
          <T size={12} color={c.dim}>
            {a.enabled
              ? `Players can pay ${taka(a.perSlot)} per slot in the app and the rest at the turf.`
              : 'Off. Players pay the full price in the app.'}
          </T>
        </View>
        <Switch accessibilityLabel="Part payment" value={a.enabled} disabled={save.isPending} onValueChange={(on) => set(on, a.perSlot)} />
      </View>
      {a.enabled ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Pay now per slot, ${taka(a.perSlot)}. Change`}
          onPress={open}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            minHeight: 46,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: c.line,
            paddingHorizontal: 12,
          }}>
          <T size={14} color={c.dim} style={{ flex: 1 }}>
            Pay now per slot
          </T>
          <T size={15} weight="semibold">
            {taka(a.perSlot)}
          </T>
          <T size={13} weight="semibold" color={c.limeText} style={{ marginLeft: 12 }}>
            Change
          </T>
        </Pressable>
      ) : null}

      <Sheet visible={editing} onClose={() => setEditing(false)} title="Pay now per slot">
        <T color={c.dim}>
          What a player pays in the app for each slot when they choose part payment. They pay the rest at the turf. A slot that costs less
          is paid in full.
        </T>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {ADVANCE_PRESETS.map((p) => (
            <Chip key={p} label={taka(p)} on={amount === String(p)} onPress={() => setAmount(String(p))} />
          ))}
        </View>
        <Field
          label="Or enter an amount (taka)"
          value={amount}
          onChangeText={(t) => setAmount(t.replace(/[^0-9]/g, ''))}
          keyboardType="number-pad"
          maxLength={5}
          error={amount ? bad : null}
        />
        <T size={12} color={c.dim}>
          New checkouts only. Bookings already paid keep what they paid.
        </T>
        <Button
          label={`Save ${bad ? '' : taka(n)}`.trim()}
          disabled={!!bad}
          loading={save.isPending}
          onPress={() => set(true, n, () => setEditing(false))}
        />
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
      {link && v.status !== 'published' ? (
        <T size={12} color={c.dim}>
          Works once the turf is published. Until then the link shows “not active”.
        </T>
      ) : null}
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
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Copy ${label.toLowerCase()}`}
        onPress={copy}
        hitSlop={6}
        style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: c.chip, alignItems: 'center', justifyContent: 'center' }}>
        {copied ? <Check size={17} color={c.success} /> : <Copy size={16} color={c.text} />}
      </Pressable>
      {open ? (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="Open share link"
          onPress={() => void Linking.openURL(open)}
          hitSlop={6}
          style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: c.chip, alignItems: 'center', justifyContent: 'center' }}>
          <ExternalLink size={16} color={c.text} />
        </Pressable>
      ) : null}
    </View>
  );
}
