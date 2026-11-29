import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams, usePreventRemove, type Href } from 'expo-router';
import { CheckCircle2 } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, View, type LayoutChangeEvent, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useRemoveVenue, useSaveVenue, useVenueDetail } from '@/api/queries';
import { ApiError, type Venue } from '@/api/types';
import { useVenue } from '@/api/venue';
import {
  FIELD_ORDER,
  SECTION_OF,
  checkDraft,
  draftFromVenue,
  emptyDraft,
  fieldFromApi,
  snapshot,
  toInput,
  type Draft,
  type FieldKey,
  type Section,
} from '@/lib/pricing';
import { Button, Card, ErrorNote, Field, Header, Loading, Sheet, T, goBack } from '@/ui/kit';
import { useTheme } from '@/ui/theme';
import { Basics } from '@/ui/turf/basics';
import type { EditorProps } from '@/ui/turf/bits';
import { Facilities, Listing, Policy } from '@/ui/turf/more';
import { Photos } from '@/ui/turf/photos';
import { Prices } from '@/ui/turf/prices';
import { Sessions } from '@/ui/turf/sessions';
import { AcceptingBookings, StatusBadge, TurfLink } from '@/ui/turf/top';

/** API messages that come without a field → the field they're about. */
function fieldFromMessage(msg: string): FieldKey | null {
  if (/^(Session set|Sessions:|Two session sets|Only one live session set)|both live on/.test(msg)) return 'sets';
  if (/^Time-of-day price/.test(msg)) return 'bands';
  if (/^Opening hours/.test(msg)) return 'closes';
  if (/^Photos/.test(msg)) return 'photos';
  if (/Google Maps/.test(msg)) return 'mapUrl';
  return null;
}

/** The turf editor (the owner website's /turfs/[id], on a phone). `id` = a turf id or "new". */
export default function TurfEditor() {
  const { id = 'new' } = useLocalSearchParams<{ id: string }>();
  const isNew = id === 'new';
  const { c } = useTheme();
  const q = useVenueDetail(isNew ? undefined : id);

  if (!isNew && !q.data) {
    return (
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        <Header title="Turf" />
        <View style={{ padding: 16 }}>{q.error ? <ErrorNote error={q.error} onRetry={() => void q.refetch()} /> : <Loading label="Loading turf…" />}</View>
      </View>
    );
  }
  return <Editor key={id} id={id} venue={isNew ? undefined : q.data} />;
}

function Editor({ id, venue }: { id: string; venue: Venue | undefined }) {
  const isNew = !venue;
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { select, selected } = useVenue();
  const save = useSaveVenue();
  const removeVenue = useRemoveVenue();

  const [draft, setDraft] = useState<Draft>(() => (venue ? draftFromVenue(venue) : emptyDraft()));
  const [base, setBase] = useState(() => snapshot(draft));
  const [tried, setTried] = useState(false);
  const [apiErr, setApiErr] = useState<{ field: FieldKey; msg: string } | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [confirmName, setConfirmName] = useState('');
  const [leaving, setLeaving] = useState(false);

  const up = useCallback((fn: (d: Draft) => Partial<Draft>) => setDraft((d) => ({ ...d, ...fn(d) })), []);
  const problems = useMemo(() => checkDraft(draft, isNew), [draft, isNew]);
  const dirty = isNew || snapshot(draft) !== base;

  // Saved note fades after a few seconds.
  useEffect(() => {
    if (!saved) return;
    const t = setTimeout(() => setSaved(false), 3500);
    return () => clearTimeout(t);
  }, [saved]);
  // Any change hides the "Saved" note.
  const showSaved = saved && !dirty;

  // ── Ask before leaving with unsaved changes ──
  const touched = isNew ? snapshot(draft) !== snapshot(emptyDraft()) : dirty;
  const disablePrevention = usePreventRemove(touched && !save.isPending && !leaving, ({ repeat }) => {
    Alert.alert('Discard changes?', isNew ? 'This turf hasn’t been created yet.' : 'You have changes that aren’t saved.', [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: () => (setLeaving(true), repeat()) },
    ]);
  });

  // ── Scroll to a field ──
  const scroll = useRef<ScrollViewInstance>(null);
  const sectionY = useRef<Partial<Record<Section, number>>>({});
  const fieldY = useRef<Partial<Record<FieldKey, number>>>({});
  const at = useCallback((k: FieldKey) => (e: LayoutChangeEvent) => void (fieldY.current[k] = e.nativeEvent.layout.y), []);
  const section = useCallback((s: Section) => (e: LayoutChangeEvent) => void (sectionY.current[s] = e.nativeEvent.layout.y), []);
  const scrollTo = (k: FieldKey) => {
    const y = (sectionY.current[SECTION_OF[k]] ?? 0) + (fieldY.current[k] ?? 0);
    scroll.current?.scrollTo({ y: Math.max(0, y - 16), animated: true });
  };

  const err = useCallback(
    (k: FieldKey) => (apiErr?.field === k ? apiErr.msg : undefined) ?? (tried ? problems[k] : undefined),
    [apiErr, tried, problems],
  );

  const submit = () => {
    setTried(true);
    setApiErr(null);
    setSaveError(null);
    const bad = FIELD_ORDER.find((k) => problems[k]);
    if (bad) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
      scrollTo(bad);
      return;
    }
    save.mutate(
      { id: isNew ? undefined : id, body: toInput(draft) },
      {
        onSuccess: (v) => {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
          if (isNew) {
            select(v.id);
            setLeaving(true);
            disablePrevention();
            router.replace(`/turf/${v.id}` as Href);
            return;
          }
          const next = draftFromVenue(v);
          setDraft(next);
          setBase(snapshot(next));
          setTried(false);
          setSaved(true);
        },
        onError: (e) => {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
          const field = (e instanceof ApiError ? fieldFromApi(e.field) : null) ?? fieldFromMessage(e.message);
          if (field) {
            setApiErr({ field, msg: e.message });
            if (field === 'sets' || field === 'bands') setSaveError(e.message);
            scrollTo(field);
          } else setSaveError(e.message);
        },
      },
    );
  };

  const doRemove = () =>
    removeVenue.mutate(id, {
      onSuccess: () => {
        setRemoving(false);
        if (selected === id) select('all');
        setLeaving(true);
        disablePrevention();
        if (router.canGoBack()) router.back();
        else router.replace('/turfs' as Href);
      },
      onError: (e) => Alert.alert('Couldn’t remove it', e.message),
    });

  const props: EditorProps = { d: draft, up, err, at, section };
  const title = draft.name.trim() || venue?.name || 'New turf';
  const nameMatches = !!venue && confirmName.trim() === venue.name.trim();

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Header title={title} subtitle={isNew ? 'Add a turf' : venue.ref} onBack={goBack} right={venue ? <StatusBadge status={venue.status} /> : null} />
      <ScrollView ref={scroll} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24, gap: 14 }} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
        {venue ? <AcceptingBookings v={venue} /> : null}
        {venue ? <TurfLink v={venue} /> : null}
        <Basics {...props} />
        <Photos {...props} />
        <Sessions {...props} />
        <Prices {...props} />
        <Facilities {...props} />
        <Policy {...props} />
        <Listing {...props} isNew={isNew} onRemove={() => (setConfirmName(''), setRemoving(true))} />
      </ScrollView>

      {/* Sticky save bar, above the safe area. */}
      <View style={{ borderTopWidth: 1, borderTopColor: c.line, backgroundColor: c.card, paddingHorizontal: 16, paddingTop: 10, paddingBottom: insets.bottom + 10, gap: 8 }}>
        {saveError ? (
          <Card tone="orange" style={{ padding: 10 }}>
            <T size={13} color={c.orange}>
              {saveError}
            </T>
          </Card>
        ) : null}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            {showSaved ? <CheckCircle2 size={16} color={c.success} /> : null}
            <T size={13} color={showSaved ? c.success : c.dim} style={{ flex: 1 }}>
              {showSaved ? 'Saved. Players see the changes now.' : isNew ? 'New turf, not created yet' : dirty ? 'Unsaved changes' : 'All changes saved'}
            </T>
          </View>
          <Button label={isNew ? 'Create turf' : 'Save changes'} loading={save.isPending} disabled={!dirty} onPress={submit} />
        </View>
      </View>

      <Sheet visible={removing} onClose={() => setRemoving(false)} title="Remove this turf?">
        <T color={c.dim}>Hides it from players for good. Bookings and history are kept. Type the turf’s name to confirm.</T>
        <Field label={`Type “${venue?.name ?? ''}”`} value={confirmName} onChangeText={setConfirmName} autoCapitalize="none" autoCorrect={false} placeholder={venue?.name} />
        <Button kind="danger" label="Remove this turf" disabled={!nameMatches} loading={removeVenue.isPending} onPress={doRemove} />
      </Sheet>
    </KeyboardAvoidingView>
  );
}
