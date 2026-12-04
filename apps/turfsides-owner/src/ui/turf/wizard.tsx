import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import { useQueryClient } from '@tanstack/react-query';
import { router, type Href } from 'expo-router';
import { AlertCircle, CheckCircle2, ChevronRight, CloudOff, Trash2 } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Pressable, ScrollView, View, type LayoutChangeEvent, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useBookings, useRemoveVenue, useSaveVenue } from '@/api/queries';
import { useSession } from '@/api/session';
import { ApiError, type Venue } from '@/api/types';
import { useVenue } from '@/api/venue';
import {
  FIELD_ORDER,
  SECTION_OF,
  checkDraft,
  draftFromVenue,
  emptyDraft,
  fieldFromApi,
  hoursLabel,
  lengthLabel,
  sessionMinutes,
  snapshot,
  toInput,
  type Draft,
  type FieldKey,
  type Section,
} from '@/lib/pricing';
import { confirmDelete } from '@/ui/confirm';
import { Button, Card, Header, Loading, T, goBack } from '@/ui/kit';
import { useTheme } from '@/ui/theme';
import { Basics } from '@/ui/turf/basics';
import type { EditorProps } from '@/ui/turf/bits';
import { Facilities, Policy } from '@/ui/turf/more';
import { Photos } from '@/ui/turf/photos';
import { Prices } from '@/ui/turf/prices';
import { Sessions } from '@/ui/turf/sessions';
import { StatusBadge } from '@/ui/turf/top';

/** A new turf, one step at a time. The order puts everything the API needs first, so the draft
 *  reaches the server as early as possible (after Prices). */
const STEPS: { title: string; sections: Section[] }[] = [
  { title: 'Basics', sections: ['basics'] },
  { title: 'Hours & sessions', sections: ['sessions'] },
  { title: 'Prices', sections: ['prices'] },
  { title: 'Photos', sections: ['photos'] },
  { title: 'Facilities & rules', sections: ['facilities', 'policy'] },
  { title: 'Review & publish', sections: [] },
];
const LAST = STEPS.length - 1;
const stepOf = (k: FieldKey) => STEPS.findIndex((s) => s.sections.includes(SECTION_OF[k]));

/**
 * Unfinished new turf, kept on this phone until the server has it: one per account, so another
 * Partner signing in on the same phone never sees it.
 */
export const LEGACY_DRAFT_KEY = 'turfsides.newTurfDraft.v1';
const draftKey = (userId: string | undefined) => `${LEGACY_DRAFT_KEY}:${userId ?? 'none'}`;
type Local = { draft: Draft; step: number };

/** Photos still uploading (or failed) can't be kept: keep only the uploaded ones. */
const keepable = (d: Draft): Draft => ({ ...d, photos: d.photos.filter((p) => p.url && !p.busy && !p.failed).map((p) => ({ id: p.id, url: p.url })) });

/**
 * Add a turf in steps (Next / Back), saving as you go:
 * - from the first letter, on this phone (so closing the app loses nothing);
 * - once the API's required details are in, on the server as a Draft (hidden from players);
 * - Publish on the last step makes it live.
 * Also opens drafts made earlier, at the first step that still needs something.
 */
export function TurfWizard({ venue }: { venue?: Venue }) {
  const LOCAL_KEY = draftKey(useSession().user?.id);
  const [initial, setInitial] = useState<Local | null>(venue ? { draft: draftFromVenue(venue), step: -1 } : null);
  const [restored, setRestored] = useState(false);

  useEffect(() => {
    if (venue) return;
    AsyncStorage.getItem(LOCAL_KEY)
      .then((raw) => {
        void AsyncStorage.removeItem(LEGACY_DRAFT_KEY).catch(() => {}); // the old shared draft: whose it was isn't known
        const saved = raw ? (JSON.parse(raw) as Local) : null;
        if (saved?.draft) setRestored(true);
        setInitial(saved?.draft ? { draft: { ...emptyDraft(), ...saved.draft }, step: saved.step } : { draft: emptyDraft(), step: 0 });
      })
      .catch(() => setInitial({ draft: emptyDraft(), step: 0 }));
  }, [venue, LOCAL_KEY]);

  const { c } = useTheme();
  if (!initial) {
    return (
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        <Header title="New turf" />
        <Loading />
      </View>
    );
  }
  return <Wizard venue={venue} initial={initial} restored={restored} />;
}

function Wizard({ venue, initial, restored }: { venue?: Venue; initial: Local; restored: boolean }) {
  const LOCAL_KEY = draftKey(useSession().user?.id);
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { select, selected } = useVenue();
  const save = useSaveVenue();
  const remove = useRemoveVenue();
  // Only a turf that has never been live (and has no bookings) can be deleted. The booking check
  // also covers servers that don't send `everPublished` yet.
  const history = useBookings({ venueId: venue?.id, limit: 1 }, !!venue?.id);
  const deletable = !!venue && !venue.everPublished && history.data?.total === 0;
  // `mutate` keeps its identity between renders (the result object doesn't).
  const { mutate } = save;

  const [draft, setDraft] = useState<Draft>(initial.draft);
  // A draft from the server opens at the first step that still needs something.
  const [step, setStep] = useState(() => {
    if (initial.step >= 0) return Math.min(initial.step, LAST);
    const bad = FIELD_ORDER.find((k) => checkDraft(initial.draft, true)[k]);
    return bad ? stepOf(bad) : LAST;
  });
  const [reached, setReached] = useState(step);
  const [tried, setTried] = useState<Set<number>>(new Set());
  const [apiErr, setApiErr] = useState<{ field: FieldKey; msg: string } | null>(null);
  const [showRestored, setShowRestored] = useState(restored);

  // ── Saving ──
  const [serverId, setServerId] = useState(venue?.id);
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'local' | 'error'>(venue ? 'saved' : 'idle');
  const [saveMsg, setSaveMsg] = useState('');
  const savedSnap = useRef(venue ? snapshot(initial.draft) : '');
  const inFlight = useRef(false);
  // Asked to save while a save was running: done right after it (a publish is never dropped).
  const queued = useRef<{ publish: boolean; onDone?: (v: Venue) => void } | null>(null);
  const qc = useQueryClient();
  const pushRef = useRef<(publish: boolean, onDone?: (v: Venue) => void) => boolean>(() => false);
  const latest = useRef(draft);
  const idRef = useRef(serverId);
  const [left, setLeft] = useState(false);
  // Published or deleted: nothing more may be saved (a late auto-save would turn it back into a draft).
  const done = useRef(false);
  useEffect(() => {
    latest.current = draft;
  }, [draft]);

  const up = useCallback((fn: (d: Draft) => Partial<Draft>) => {
    setApiErr(null);
    setDraft((d) => ({ ...d, ...fn(d) }));
  }, []);

  /** Send the draft to the server when it has everything the API needs (one save at a time). */
  const pushToServer = useCallback(
    (publish = false, onDone?: (v: Venue) => void) => {
      if (done.current) return true;
      const d = { ...latest.current, published: publish || latest.current.published };
      if (Object.keys(checkDraft(d, false)).length) return false;
      const snap = snapshot(d);
      if (!publish && snap === savedSnap.current) return true;
      if (inFlight.current) {
        if (!queued.current?.publish) queued.current = { publish, onDone };
        if (publish) setStatus('saving');
        return true;
      }
      inFlight.current = true;
      setStatus('saving');
      mutate(
        { id: idRef.current, body: toInput(d) },
        {
          onSuccess: (v) => {
            savedSnap.current = snap;
            if (!idRef.current) {
              idRef.current = v.id;
              setServerId(v.id);
              void AsyncStorage.removeItem(LOCAL_KEY).catch(() => {});
            }
            setStatus('saved');
            setSaveMsg('');
            onDone?.(v);
          },
          onError: (e) => {
            setStatus('error');
            setSaveMsg(e.message);
            const field = e instanceof ApiError ? fieldFromApi(e.field) : null;
            if (field) setApiErr({ field, msg: e.message });
          },
          onSettled: () => {
            inFlight.current = false;
            const q = queued.current;
            queued.current = null;
            if (q) pushRef.current(q.publish, q.onDone);
          },
        },
      );
      return true;
    },
    [mutate, LOCAL_KEY],
  );
  useEffect(() => {
    pushRef.current = pushToServer;
  }, [pushToServer]);

  // Every change: on the phone at once (until the server has it), on the server after a pause.
  useEffect(() => {
    if (left) return;
    if (!idRef.current && snapshot(draft) !== snapshot(emptyDraft())) {
      void AsyncStorage.setItem(LOCAL_KEY, JSON.stringify({ draft: keepable(draft), step } satisfies Local)).catch(() => {});
    }
    const t = setTimeout(() => void pushToServer(), 1200);
    return () => clearTimeout(t);
  }, [draft, step, pushToServer, left, LOCAL_KEY]);
  // Not on the server yet, but kept on this phone.
  const shownStatus = status === 'idle' && !serverId && snapshot(draft) !== snapshot(emptyDraft()) ? 'local' : status;

  // ── Steps ──
  const problems = useMemo(() => checkDraft(draft, true), [draft]);
  const stepProblems = (i: number) => FIELD_ORDER.filter((k) => problems[k] && stepOf(k) === i);
  const err = useCallback(
    (k: FieldKey) => (apiErr?.field === k ? apiErr.msg : undefined) ?? (tried.has(stepOf(k)) ? problems[k] : undefined),
    [apiErr, tried, problems],
  );

  const scroll = useRef<ScrollViewInstance>(null);
  const sectionY = useRef<Partial<Record<Section, number>>>({});
  const fieldY = useRef<Partial<Record<FieldKey, number>>>({});
  const at = useCallback((k: FieldKey) => (e: LayoutChangeEvent) => void (fieldY.current[k] = e.nativeEvent.layout.y), []);
  const section = useCallback((s: Section) => (e: LayoutChangeEvent) => void (sectionY.current[s] = e.nativeEvent.layout.y), []);
  const scrollTo = (k: FieldKey) => scroll.current?.scrollTo({ y: Math.max(0, (sectionY.current[SECTION_OF[k]] ?? 0) + (fieldY.current[k] ?? 0) - 16), animated: true });

  const go = (i: number) => {
    setStep(i);
    setReached((r) => Math.max(r, i));
    scroll.current?.scrollTo({ y: 0, animated: false });
  };
  const next = () => {
    const bad = stepProblems(step);
    if (bad.length) {
      setTried((t) => new Set(t).add(step));
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
      scrollTo(bad[0]!);
      return;
    }
    void Haptics.selectionAsync().catch(() => {});
    pushToServer();
    go(step + 1);
  };
  const back = () => go(step - 1);

  const publish = () => {
    const bad = FIELD_ORDER.find((k) => problems[k]);
    if (bad) {
      const i = stepOf(bad);
      setTried((t) => new Set(t).add(i));
      go(i);
      return;
    }
    const sent = pushToServer(true, (v) => {
      done.current = true;
      latest.current = { ...latest.current, published: true };
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      select(v.id);
      // Show it as published at once (the turf page picks the full editor for published turfs).
      qc.setQueryData(['venues', v.id], v);
      setLeft(true);
      router.replace(`/turf/${v.id}` as Href);
    });
    if (!sent) setStatus('error');
  };

  const deleteDraft = () =>
    confirmDelete({
      title: 'Delete this draft?',
      message: `${draft.name.trim() || 'This turf'} moves to Archived under Turfs. Players never see it; TurfSides can bring it back.`,
      onConfirm: () =>
        remove.mutate(serverId!, {
          onSuccess: () => {
            done.current = true;
            if (selected === serverId) select('all');
            setLeft(true);
            if (router.canGoBack()) router.back();
            else router.replace('/turfs' as Href);
          },
          onError: (e) => Alert.alert('Couldn’t delete it', e.message),
        }),
    });

  // Back (header, swipe, Android back) closes the form from any step: nothing is lost, it's a draft
  // (on this phone, and on the account once the price is in). The Back button moves one step.
  // Leaving with changes the server hasn't had yet: send them.
  useEffect(() => () => void (idRef.current && pushToServer()), [pushToServer]);

  const props: EditorProps = { d: draft, up, err, at, section };
  const title = draft.name.trim() || venue?.name || 'New turf';

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg }} behavior="padding">
      <Header title={title} subtitle={serverId ? 'Draft · saved as you go' : 'New turf · saved as you go'} onBack={goBack} right={serverId ? <StatusBadge status="draft" /> : null} />
      <StepBar step={step} reached={reached} onGo={go} />

      <ScrollView ref={scroll} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24, gap: 14 }} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
        {showRestored && step < LAST ? (
          <Card tone="lime" style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12 }}>
            <T size={13} style={{ flex: 1 }}>
              We kept your unfinished turf. Carry on where you left off.
            </T>
            <Button
              small
              kind="ghost"
              label="Start over"
              onPress={() => {
                void AsyncStorage.removeItem(LOCAL_KEY).catch(() => {});
                setDraft(emptyDraft());
                setTried(new Set());
                setStatus('idle');
                setShowRestored(false);
                go(0);
                setReached(0);
              }}
            />
          </Card>
        ) : null}
        {step === 0 ? <Basics {...props} /> : null}
        {step === 1 ? <Sessions {...props} /> : null}
        {step === 2 ? <Prices {...props} /> : null}
        {step === 3 ? <Photos {...props} /> : null}
        {step === 4 ? (
          <>
            <Facilities {...props} />
            <Policy {...props} />
          </>
        ) : null}
        {step === LAST ? <Review d={draft} problems={stepProblems} onGo={go} onDelete={serverId && (deletable || !venue) ? deleteDraft : undefined} /> : null}
      </ScrollView>

      <View style={{ borderTopWidth: 1, borderTopColor: c.line, backgroundColor: c.card, paddingHorizontal: 16, paddingTop: 10, paddingBottom: insets.bottom + 10, gap: 10 }}>
        <SaveNote status={shownStatus} msg={saveMsg} />
        <View style={{ flexDirection: 'row', gap: 10 }}>
          {step > 0 ? <Button kind="outline" label="Back" onPress={back} style={{ flex: 1 }} /> : null}
          {step < LAST ? (
            <Button label={`Next: ${STEPS[step + 1]!.title}`} icon={(fg) => <ChevronRight size={18} color={fg} />} onPress={next} style={{ flex: 2 }} />
          ) : (
            <Button kind="lime" label="Publish turf" loading={save.isPending} onPress={publish} style={{ flex: 2 }} />
          )}
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

/** "Step 2 of 6 · Hours & sessions" with a segment per step; tap a step you've been to. */
function StepBar({ step, reached, onGo }: { step: number; reached: number; onGo: (i: number) => void }) {
  const { c, dark } = useTheme();
  return (
    <View style={{ paddingHorizontal: 16, paddingBottom: 12, gap: 8 }}>
      <View style={{ flexDirection: 'row', gap: 4 }}>
        {STEPS.map((s, i) => (
          <Pressable
            key={s.title}
            accessibilityRole="button"
            accessibilityLabel={`Step ${i + 1}, ${s.title}`}
            accessibilityState={{ selected: i === step, disabled: i > reached }}
            disabled={i > reached}
            hitSlop={{ top: 10, bottom: 10 }}
            onPress={() => onGo(i)}
            style={{ flex: 1, height: 5, borderRadius: 3, backgroundColor: i < step ? (dark ? c.lime : c.hero) : i === step ? c.lime : c.chip }}
          />
        ))}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
        <T size={12} weight="semibold" color={c.dim}>
          STEP {step + 1} OF {STEPS.length}
        </T>
        <T size={15} weight="semibold">
          {STEPS[step]!.title}
        </T>
      </View>
    </View>
  );
}

function SaveNote({ status, msg }: { status: 'idle' | 'saving' | 'saved' | 'local' | 'error'; msg: string }) {
  const { c } = useTheme();
  if (status === 'idle') return null;
  const text = {
    saving: 'Saving draft…',
    saved: 'Draft saved. Players can’t see it until you publish.',
    local: 'Draft saved on this phone. It goes to your account once the price is in.',
    error: msg ? `Couldn’t save the draft: ${msg}` : 'Fill in the steps marked below, then publish.',
  }[status];
  const color = status === 'error' ? c.orange : status === 'saved' ? c.success : c.dim;
  const Icon = status === 'error' ? AlertCircle : status === 'local' ? CloudOff : CheckCircle2;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      {status !== 'saving' ? <Icon size={14} color={color} /> : null}
      <T size={12} color={color} style={{ flex: 1 }} numberOfLines={2}>
        {text}
      </T>
    </View>
  );
}

/** The last step: every earlier step with a summary, ticked or "needs attention". Tap one to fix it. */
function Review({ d, problems, onGo, onDelete }: { d: Draft; problems: (i: number) => FieldKey[]; onGo: (i: number) => void; onDelete?: () => void }) {
  const { c } = useTheme();
  const len = sessionMinutes(d);
  const live = d.sets.filter((s) => s.live).length;
  const extras = d.bands.length + d.weekday.length;
  const summary = [
    [d.name.trim(), d.area.trim()].filter(Boolean).join(' · ') || 'Name and address',
    d.mode === 'fixed' ? `${hoursLabel(d.opens, d.closes)} · ${Number.isInteger(len) ? lengthLabel(len) : '—'} sessions` : `${live || d.sets.length} session set${(live || d.sets.length) === 1 ? '' : 's'}`,
    d.standard.trim() ? `৳${Number(d.standard.trim()).toLocaleString('en-US')} per session${extras ? ` · ${extras} special price${extras === 1 ? '' : 's'}` : ''}` : 'No price yet',
    d.photos.length ? `${d.photos.length} photo${d.photos.length === 1 ? '' : 's'}` : 'No photos yet (you can add them later)',
    d.amenities.length || d.rules.some((r) => r.trim())
      ? `${d.amenities.length} facilit${d.amenities.length === 1 ? 'y' : 'ies'} · ${d.rules.filter((r) => r.trim()).length} rules`
      : 'None added yet (you can add them later)',
  ];
  return (
    <View style={{ gap: 10 }}>
      <T color={c.dim}>Check everything once more. Players can find and book your turf as soon as you publish it.</T>
      {STEPS.slice(0, LAST).map((s, i) => {
        const bad = problems(i).length > 0;
        return (
          <Pressable key={s.title} accessibilityRole="button" accessibilityHint="Opens this step" onPress={() => onGo(i)}>
            <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 12, borderColor: bad ? c.orangeLine : c.line }}>
              {bad ? <AlertCircle size={20} color={c.orange} /> : <CheckCircle2 size={20} color={c.success} />}
              <View style={{ flex: 1, minWidth: 0 }}>
                <T weight="semibold">{s.title}</T>
                <T size={12} color={bad ? c.orange : c.dim} numberOfLines={2}>
                  {bad ? 'Needs attention' : summary[i]}
                </T>
              </View>
              <ChevronRight size={18} color={c.dim} />
            </Card>
          </Pressable>
        );
      })}
      {onDelete ? <Button small kind="ghost" label="Delete this draft" icon={<Trash2 size={15} color={c.danger} />} onPress={onDelete} style={{ alignSelf: 'center', marginTop: 6 }} /> : null}
    </View>
  );
}
