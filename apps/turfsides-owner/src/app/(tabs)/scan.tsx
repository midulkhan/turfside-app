import { useQueryClient } from '@tanstack/react-query';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { router, useFocusEffect } from 'expo-router';
import { CircleAlert, ClipboardPaste, Flashlight, ScanLine, Search } from 'lucide-react-native';
import { useCallback, useRef, useState } from 'react';
import { Linking, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import * as api from '@/api/client';
import { ApiError, type PassBooking } from '@/api/types';
import { useVenue } from '@/api/venue';
import { fromPoisha, onCalendar, relDay, shortDay, timeRange } from '@/lib/format';
import { readPass, type PassTicket } from '@/lib/pass';
import { playTicketFound } from '@/lib/sound';
import { FoundCheck } from '@/ui/found-check';
import { Badge, Button, Card, Loading, T } from '@/ui/kit';
import { AppHeader, statusLabel, statusTone, TimesList } from '@/ui/parts';
import { useTheme } from '@/ui/theme';

type Result =
  | { state: 'checking'; token: string; local: PassTicket | null }
  | { state: 'ready'; token: string; local: PassTicket | null; booking: PassBooking; ok: boolean; early?: string }
  | { state: 'admitted'; token: string; local: PassTicket | null; booking: PassBooking }
  | { state: 'error'; token: string; local: PassTicket | null; message: string; retry?: boolean };

const errorText = (e: unknown) =>
  e instanceof ApiError
    ? e.code === 'invalid'
      ? 'This QR isn’t a valid TurfSides ticket, or it has expired.'
      : e.code === 'forbidden'
        ? 'This ticket is for a turf that isn’t yours.'
        : e.message // conflict: the server says why (already used, cancelled, over)
    : 'Couldn’t check this ticket. Try again.';

/** Worth asking again: the answer never came (no connection), rather than a no. */
const canRetry = (e: unknown) => !(e instanceof ApiError) || e.code === 'network' || e.code === 'internal' || e.code === 'rate_limited';

/** Scan a player's ticket QR at the gate: show it at once, confirm with the server, then admit. */
export default function Scan() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const { venues } = useVenue();
  const [perm, requestPerm] = useCameraPermissions();
  const [focused, setFocused] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [torch, setTorch] = useState(false);
  const last = useRef<{ data: string; at: number } | null>(null);

  // Only one camera preview may run at a time: unmount it whenever this tab isn't in front.
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => (setFocused(false), setTorch(false));
    }, []),
  );

  const check = useCallback(async (token: string) => {
    const local = readPass(token);
    setResult({ state: 'checking', token, local });
    try {
      const r = await api.verifyPass(token);
      // Found: always the positive feedback (any note about timing or use shows on the card).
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      playTicketFound();
      setResult({ state: 'ready', token, local, booking: r.booking, ok: r.ok, early: r.early?.message });
    } catch (e) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
      setResult({ state: 'error', token, local, message: errorText(e), retry: canRetry(e) });
    }
  }, []);


  const onScanned = ({ data }: { data: string }) => {
    if (result) return; // one ticket at a time
    const now = Date.now();
    if (last.current && last.current.data === data && now - last.current.at < 2500) return;
    last.current = { data, at: now };
    void check(data);
  };

  const admit = async () => {
    if (!result || result.state !== 'ready') return;
    setBusy(true);
    try {
      const r = await api.checkInPass(result.token);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      setResult({ state: 'admitted', token: result.token, local: result.local, booking: r.booking });
      void qc.invalidateQueries({ queryKey: ['live'] });
    } catch (e) {
      setResult({ state: 'error', token: result.token, local: result.local, message: errorText(e), retry: canRetry(e) });
    } finally {
      setBusy(false);
    }
  };

  const paste = async () => {
    const text = (await Clipboard.getStringAsync()).trim();
    if (text) void check(text);
  };

  const next = () => {
    setResult(null);
    last.current = null;
  };

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <AppHeader eyebrow="Point at the QR on the player’s ticket" title="Scan ticket" allTurfs={false} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 24, gap: 12 }}>
        {result ? (
          <ResultCard r={result} busy={busy} onAdmit={admit} onNext={next} onRetry={() => void check(result.token)} venueName={(id) => venues.find((v) => v.id === id)?.name} />
        ) : !perm ? (
          <Loading />
        ) : !perm.granted ? (
          <Card style={{ gap: 12, alignItems: 'center', paddingVertical: 28 }}>
            <ScanLine size={36} color={c.dim} />
            <T weight="semibold" align="center">
              Allow the camera to scan tickets
            </T>
            <T size={13} color={c.dim} align="center">
              TurfSides Partner only uses the camera here, to read ticket QR codes.
            </T>
            <Button
              label={perm.canAskAgain ? 'Allow camera' : 'Open Settings to allow it'}
              onPress={() => void (perm.canAskAgain ? requestPerm() : Linking.openSettings())}
            />
          </Card>
        ) : (
          <View style={{ width: '100%', maxWidth: 520, alignSelf: 'center', aspectRatio: 1, borderRadius: 24, overflow: 'hidden', backgroundColor: '#000' }}>
            {focused ? (
              <CameraView
                style={{ flex: 1 }}
                facing="back"
                enableTorch={torch}
                barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                onBarcodeScanned={result ? undefined : onScanned}
              />
            ) : null}
            <View
              pointerEvents="none"
              style={{
                position: 'absolute',
                top: '18%',
                left: '18%',
                right: '18%',
                bottom: '18%',
                borderWidth: 3,
                borderColor: c.lime,
                borderRadius: 24,
              }}
            />
          </View>
        )}
        {!result ? (
          <View style={{ flexDirection: 'row', gap: 8, width: '100%', maxWidth: 520, alignSelf: 'center' }}>
            {perm?.granted ? (
              <Button
                kind="outline"
                label={torch ? 'Light off' : 'Light on'}
                icon={(fg) => <Flashlight size={16} color={fg} />}
                onPress={() => setTorch((x) => !x)}
              />
            ) : null}
            {/* A dead phone or a cracked screen: the booking can be found and checked in by hand. */}
            <Button kind="outline" label="Find by name or phone" icon={(fg) => <Search size={16} color={fg} />} style={{ flex: 1 }} onPress={() => router.push('/search')} />
          </View>
        ) : null}
        {!result ? (
          <Button
            kind="ghost"
            label="Paste the QR text instead"
            icon={(fg) => <ClipboardPaste size={16} color={fg} />}
            onPress={() => void paste()}
          />
        ) : null}
      </ScrollView>
    </View>
  );
}

function ResultCard({
  r,
  busy,
  onAdmit,
  onNext,
  onRetry,
  venueName,
}: {
  r: Result;
  busy: boolean;
  onAdmit: () => void;
  onNext: () => void;
  onRetry: () => void;
  venueName: (id: string) => string | undefined;
}) {
  const { c } = useTheme();
  const b = r.state === 'ready' || r.state === 'admitted' ? r.booking : null;
  const t = r.local;
  const name = b?.holder.name ?? t?.name ?? 'Player';
  // The calendar day it's played (a 1:00 AM session stored on Friday as 1500 is Saturday 1:00 AM).
  const cal = b ? onCalendar({ day: b.day, start: b.start, end: b.end }) : null;
  const when = cal ? `${relDay(cal.day)}, ${timeRange(cal.start, cal.end)}` : t ? `${shortDay(t.date)}, ${t.from}–${t.to}` : null;
  const due = b && b.dueAtVenue > 0 ? b.dueAtVenue : 0;

  // A ticket that was found always reads as found (green, a check); what it means for the gate
  // (too early, already used, cancelled) is a note under it, not the headline.
  const found = r.state === 'ready' || r.state === 'admitted';
  const tone = found ? 'lime' : r.state === 'checking' ? undefined : 'orange';
  const headline = r.state === 'checking' ? 'Checking ticket…' : r.state === 'admitted' ? 'Checked in' : r.state === 'error' ? 'Can’t check in' : 'Ticket found';
  const note =
    r.state !== 'ready' || r.ok
      ? null
      : r.early
        ? { text: r.early, warn: false }
        : b?.status === 'checked_in'
          ? { text: 'This pass was already used.', warn: true }
          : { text: `This ticket is ${statusLabel[b!.status].toLowerCase()}, so it can’t be checked in.`, warn: true };

  return (
    <View style={{ gap: 12 }}>
      <Card tone={tone} style={{ gap: 10, padding: 18, borderRadius: 20 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          {r.state === 'checking' ? null : found ? <FoundCheck key={r.token} size={34} /> : <CircleAlert size={26} color={c.orange} />}
          <T size={20} weight="bold" style={{ flex: 1 }}>
            {headline}
          </T>
          {b ? (
            <Badge
              label={statusLabel[r.state === 'admitted' ? 'checked_in' : b.status]}
              tone={statusTone(r.state === 'admitted' ? 'checked_in' : b.status)}
            />
          ) : null}
        </View>
        {b?.code || t?.code ? (
          <T size={14} weight="semibold" tabular color={c.dim}>
            {b?.code ?? t?.code}
          </T>
        ) : null}
        {r.state === 'error' ? <T color={c.orange}>{r.message}</T> : null}
        {r.state === 'admitted' ? <T color={c.limeText}>{name} can go to the pitch.</T> : null}
        {note ? (
          <T weight="medium" color={note.warn ? c.orange : c.text}>
            {note.text}
          </T>
        ) : null}
      </Card>

      {t || b ? (
        <Card style={{ gap: 10 }}>
          <Line label="Player" value={`${name}${b?.holder.phone || t?.phone ? ` · ${b?.holder.phone ?? t?.phone}` : ''}`} />
          {when ? <Line label={b?.times && b.times.length > 1 ? 'Now' : 'Time'} value={when} /> : null}
          {b?.times && b.times.length > 1 ? (
            <View style={{ gap: 8, paddingTop: 10, borderTopWidth: 1, borderTopColor: c.line }}>
              <T size={13} color={c.dim}>
                This ticket covers
              </T>
              <TimesList b={b} dayLabel={relDay} />
            </View>
          ) : null}
          {t ? (
            <Line label="Pitch" value={`${t.pitch} · ${t.format}`} />
          ) : b ? (
            <Line label="Turf" value={venueName(b.venueId) ?? ''} />
          ) : null}
          {b ? (
            <Line label={b.payMode === 'partial' ? 'Paid in the app' : 'Paid'} value={fromPoisha(b.paid)} />
          ) : t ? (
            <Line label="Paid" value={`৳${t.paid}${t.via ? ` · ${t.via}` : ''}`} />
          ) : null}
          {due ? <Line label="Collect at the turf" value={fromPoisha(due)} strong /> : null}
        </Card>
      ) : null}

      {r.state === 'ready' && r.ok ? (
        <Button kind="lime" label="Confirm check-in" loading={busy} onPress={onAdmit} style={{ minHeight: 54 }} />
      ) : null}
      {r.state === 'error' && r.retry ? <Button kind="lime" label="Try again" onPress={onRetry} style={{ minHeight: 54 }} /> : null}
      {r.state !== 'checking' ? (
        <Button kind={(r.state === 'error' && r.retry) || (r.state === 'ready' && r.ok) ? 'outline' : 'primary'} label="Scan next ticket" onPress={onNext} />
      ) : (
        <Loading />
      )}
    </View>
  );
}

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
      <T color={c.dim}>{label}</T>
      <T weight={strong ? 'bold' : 'semibold'} color={strong ? c.orange : c.text} style={{ flexShrink: 1 }} align="right">
        {value}
      </T>
    </View>
  );
}
