import { router, useLocalSearchParams } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useSaveTournament, useTournament } from '@/api/queries';
import type { Tournament, TournamentInput, TournamentStatus } from '@/api/types';
import { useVenue } from '@/api/venue';
import { addDays, longDay, todayDhaka, validBdPhone } from '@/lib/format';
import { Button, Card, ErrorNote, Field, Header, Loading, Segments, T, goBack, KeyboardScreen } from '@/ui/kit';
import { RangeCalendar } from '@/ui/calendar';
import { DayCalendar } from '@/ui/ends';
import { useLeaveGuard } from '@/ui/leave-guard';
import { Switch } from '@/ui/switch';
import { CoverPhoto } from '@/ui/tournament/cover-photo';
import { DEFAULT_TERMS, isDay, isTime, STATUS, STATUS_ORDER, tournamentHref } from '@/ui/tournament/meta';
import { useTheme } from '@/ui/theme';

type Form = {
  title: string;
  venueId: string;
  sport: 'football' | 'cricket';
  format: string;
  maxTeams: string;
  teamSize: string;
  startsOn: string;
  endsOn: string;
  startTime: string;
  endTime: string;
  registrationCloses: string;
  blockTurf: boolean;
  entryFee: string;
  contactPhone: string;
  prizes: string;
  coverUrl: string | null;
  description: string;
  terms: string;
  status: TournamentStatus;
};

function blank(venueId: string): Form {
  const first = addDays(todayDhaka(), 14);
  return {
    title: '',
    venueId,
    sport: 'football',
    format: '5-a-side',
    maxTeams: '8',
    teamSize: '7',
    startsOn: first,
    endsOn: first,
    startTime: '15:00',
    endTime: '22:00',
    registrationCloses: addDays(first, -2),
    blockTurf: true,
    entryFee: '3000',
    contactPhone: '',
    prizes: '',
    coverUrl: null,
    description: '',
    terms: DEFAULT_TERMS,
    status: 'draft',
  };
}

const fromTournament = (t: Tournament): Form => ({
  title: t.title,
  venueId: t.venue.id,
  sport: t.sport,
  format: t.format,
  maxTeams: String(t.maxTeams),
  teamSize: String(t.teamSize),
  startsOn: t.startsOn,
  endsOn: t.endsOn,
  startTime: t.startTime,
  endTime: t.endTime,
  registrationCloses: t.registrationCloses ?? '',
  blockTurf: t.blockTurf,
  entryFee: String(t.entryFee),
  contactPhone: t.contactPhone ?? '',
  prizes: t.prizes,
  coverUrl: t.coverUrl ?? null,
  description: t.description,
  terms: t.terms,
  status: t.status,
});

const whole = (s: string) => (/^\d+$/.test(s.trim()) ? Number(s.trim()) : NaN);

function check(f: Form) {
  const maxTeams = whole(f.maxTeams);
  const teamSize = whole(f.teamSize);
  const fee = whole(f.entryFee.replace(/,/g, ''));
  const e: Partial<Record<keyof Form, string>> = {};
  const title = f.title.trim();
  if (title.length < 3 || title.length > 100) e.title = 'Give it a title of 3 to 100 characters.';
  if (!f.venueId) e.venueId = 'Pick the turf it’s played at.';
  const format = f.format.trim();
  if (format.length < 2 || format.length > 40) e.format = 'Describe the format in 2 to 40 characters.';
  if (!(maxTeams >= 2 && maxTeams <= 128)) e.maxTeams = 'From 2 to 128 teams.';
  if (!(teamSize >= 1 && teamSize <= 30)) e.teamSize = 'From 1 to 30 players.';
  if (!isDay(f.startsOn)) e.startsOn = 'Pick the first day on the calendar.';
  // One tap on the calendar picks a single day: the last day is then the first.
  const endsOn = f.endsOn || f.startsOn;
  if (!isDay(endsOn)) e.endsOn = 'Pick the last day on the calendar.';
  else if (isDay(f.startsOn) && endsOn < f.startsOn) e.endsOn = 'The last day must be on or after the first day.';
  if (!isTime(f.startTime)) e.startTime = 'Use 24-hour time like 15:00.';
  if (!isTime(f.endTime)) e.endTime = 'Use 24-hour time like 22:00.';
  else if (isTime(f.startTime) && f.endTime === f.startTime) e.endTime = 'It must end at a different time than it starts.';
  const reg = f.registrationCloses.trim();
  if (reg && !isDay(reg)) e.registrationCloses = 'Pick the day registration closes.';
  else if (reg && isDay(endsOn) && reg > endsOn) e.registrationCloses = 'Registration must close before the tournament ends.';
  if (!(fee >= 0 && fee <= 1_000_000)) e.entryFee = 'Whole taka, from 0 to 10,00,000.';
  if (f.contactPhone.trim() && !validBdPhone(f.contactPhone)) e.contactPhone = 'Enter a Bangladesh mobile number like 017XXXXXXXX.';
  if (f.prizes.trim().length > 1000) e.prizes = 'Keep prizes under 1,000 characters.';
  if (f.description.length > 3000) e.description = 'Keep it under 3,000 characters.';
  if (f.terms.length > 5000) e.terms = 'Keep it under 5,000 characters.';
  const body: TournamentInput = {
    venueId: f.venueId,
    title,
    sport: f.sport,
    format,
    description: f.description.trim(),
    terms: f.terms.trim(),
    prizes: f.prizes.trim(),
    entryFee: fee,
    maxTeams,
    teamSize,
    startsOn: f.startsOn,
    endsOn,
    startTime: f.startTime,
    endTime: f.endTime,
    registrationCloses: reg || null,
    contactPhone: f.contactPhone.trim(),
    coverUrl: f.coverUrl,
    blockTurf: f.blockTurf,
    status: f.status,
  };
  return { errors: e, body };
}

export default function TournamentEdit() {
  const { c } = useTheme();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const q = useTournament(id);
  const { venue } = useVenue();

  if (id && !q.data) {
    return (
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        <Header title="Edit tournament" />
        <View style={{ padding: 20 }}>{q.error ? <ErrorNote error={q.error} onRetry={() => void q.refetch()} /> : <Loading />}</View>
      </View>
    );
  }
  return <TournamentForm key={id ?? 'new'} existing={id ? q.data : undefined} defaultVenueId={venue?.id ?? ''} />;
}

function TournamentForm({ existing, defaultVenueId }: { existing?: Tournament; defaultVenueId: string }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { venues } = useVenue();
  const save = useSaveTournament();
  const [f, setF] = useState<Form>(() => (existing ? fromTournament(existing) : blank(defaultVenueId)));
  const [tried, setTried] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [pending, setPending] = useState<'chosen' | 'open' | null>(null);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  // The turf list can arrive after the form opens: fall back to the chosen turf until one is picked.
  const { errors, body } = check({ ...f, venueId: f.venueId || defaultVenueId });
  const err = (k: keyof Form) => (tried ? (errors[k] ?? null) : null);

  const turfOptions = [...venues.map((v) => ({ key: v.id, label: v.name }))];
  if (existing && !turfOptions.some((o) => o.key === existing.venue.id))
    turfOptions.push({ key: existing.venue.id, label: existing.venue.name });

  const [opened] = useState(() => JSON.stringify(f));
  const leave = useLeaveGuard(JSON.stringify(f) !== opened && !save.isPending, {
    title: 'Discard changes?',
    message: existing ? 'You have changes that aren’t saved.' : 'This tournament hasn’t been created yet.',
  });

  const submit = (mode: 'chosen' | 'open') => {
    setTried(true);
    setApiError(null);
    if (Object.keys(errors).length) {
      setApiError('Some fields need fixing. Check the ones marked in red.');
      return;
    }
    setPending(mode);
    save.mutate(
      { id: existing?.id, body: mode === 'open' ? { ...body, status: 'published' } : body },
      {
        onSuccess: (t) => leave(() => (existing ? goBack() : router.replace(tournamentHref(t.id)))),
        onError: (e) => setApiError(e.message),
        onSettled: () => setPending(null),
      },
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Header title={existing ? 'Edit tournament' : 'New tournament'} subtitle={existing?.title} />
      <KeyboardScreen style={{ flex: 1 }}>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 28, gap: 14 }}>
          <Section title="Tournament details">
            <Field
              label="Title *"
              value={f.title}
              onChangeText={(v) => set('title', v)}
              maxLength={100}
              placeholder="Winter Cup 2026"
              error={err('title')}
            />
            <Choice label="Turf" error={err('venueId')}>
              {turfOptions.length ? (
                <Segments items={turfOptions} value={f.venueId || defaultVenueId} onChange={(v) => set('venueId', v)} />
              ) : (
                <T size={13} color={c.dim}>
                  Add a turf first.
                </T>
              )}
            </Choice>
            <Choice label="Sport">
              <Segments
                items={[
                  { key: 'football', label: 'Football' },
                  { key: 'cricket', label: 'Cricket' },
                ]}
                value={f.sport}
                onChange={(v) => set('sport', v)}
              />
            </Choice>
            <Field
              label="Format"
              value={f.format}
              onChangeText={(v) => set('format', v)}
              maxLength={40}
              placeholder="5v5 single elimination"
              error={err('format')}
            />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <View style={{ flex: 1 }}>
                <Field
                  label="Teams (max)"
                  value={f.maxTeams}
                  onChangeText={(v) => set('maxTeams', v)}
                  keyboardType="number-pad"
                  maxLength={3}
                  error={err('maxTeams')}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Field
                  label="Players per team"
                  value={f.teamSize}
                  onChangeText={(v) => set('teamSize', v)}
                  keyboardType="number-pad"
                  maxLength={2}
                  error={err('teamSize')}
                />
              </View>
            </View>
          </Section>

          <Section title="When" subtitle="Each day of the tournament runs during these hours.">
            {/* Days are picked on a calendar: typing YYYY-MM-DD on a phone is slow and easy to get wrong. */}
            <View style={{ gap: 8 }}>
              <T size={13} weight="medium" color={c.dim}>
                {isDay(f.startsOn)
                  ? !f.endsOn || f.endsOn === f.startsOn
                    ? `${longDay(f.startsOn)} (one day). Tap a later day for more.`
                    : `${longDay(f.startsOn)} – ${longDay(f.endsOn)}`
                  : 'Tap the first day, then the last'}
              </T>
              <RangeCalendar
                from={f.startsOn}
                to={f.endsOn}
                min={existing ? undefined : todayDhaka()}
                onChange={(r) => setF((x) => ({ ...x, startsOn: r.from, endsOn: r.to }))}
              />
              {err('startsOn') || err('endsOn') ? (
                <T size={12} color={c.orange}>
                  {err('startsOn') ?? err('endsOn')}
                </T>
              ) : null}
            </View>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <View style={{ flex: 1 }}>
                <Field
                  label="Starts at"
                  value={f.startTime}
                  onChangeText={(v) => set('startTime', v.trim())}
                  placeholder="HH:MM"
                  maxLength={5}
                  keyboardType="numbers-and-punctuation"
                  autoCorrect={false}
                  hint="24-hour"
                  error={err('startTime')}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Field
                  label="Ends at"
                  value={f.endTime}
                  onChangeText={(v) => set('endTime', v.trim())}
                  placeholder="HH:MM"
                  maxLength={5}
                  keyboardType="numbers-and-punctuation"
                  autoCorrect={false}
                  hint="24-hour"
                  error={err('endTime')}
                />
              </View>
            </View>
            <View style={{ gap: 8 }}>
              <T size={13} weight="medium" color={c.dim}>
                {isDay(f.registrationCloses)
                  ? `Registration closes ${longDay(f.registrationCloses)}. Last day teams can enter.`
                  : 'Registration closes: the last day teams can enter.'}
              </T>
              <DayCalendar value={f.registrationCloses} min={existing ? undefined : todayDhaka()} onChange={(d) => set('registrationCloses', d)} />
              {err('registrationCloses') ? (
                <T size={12} color={c.orange}>
                  {err('registrationCloses')}
                </T>
              ) : null}
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View style={{ flex: 1, gap: 2 }}>
                <T weight="medium">Close the turf for bookings during the tournament</T>
                <T size={12} color={c.dim}>
                  While it’s open for entries, players can’t book those hours. Existing bookings must be moved first.
                </T>
              </View>
              <Switch
                value={f.blockTurf}
                onValueChange={(v) => set('blockTurf', v)}
                accessibilityLabel="Close the turf for bookings during the tournament"
              />
            </View>
          </Section>

          <Section title="Entry & prizes">
            <Field
              label="Entry fee per team (৳)"
              value={f.entryFee}
              onChangeText={(v) => set('entryFee', v)}
              keyboardType="number-pad"
              maxLength={9}
              hint="Whole taka. 0 for free entry."
              error={err('entryFee')}
            />
            <Field
              label="Contact number"
              value={f.contactPhone}
              onChangeText={(v) => set('contactPhone', v)}
              keyboardType="phone-pad"
              autoComplete="tel"
              maxLength={20}
              placeholder="017XXXXXXXX"
              error={err('contactPhone')}
            />
            <Field
              label="Prizes"
              value={f.prizes}
              onChangeText={(v) => set('prizes', v)}
              multiline
              maxLength={1000}
              placeholder="Champion: ৳20,000 + trophy · Runner-up: ৳10,000 · MVP award"
              error={err('prizes')}
            />
            <CoverPhoto url={f.coverUrl} onChange={(u) => set('coverUrl', u)} onBusy={setUploading} />
          </Section>

          <Section title="Description, terms & conditions">
            <Field
              label="Description"
              value={f.description}
              onChangeText={(v) => set('description', v)}
              multiline
              maxLength={3000}
              placeholder="Format, groups, match length, and what to bring…"
              style={{ minHeight: 120 }}
              hint={`${f.description.length}/3000`}
              error={err('description')}
            />
            <Field
              label="Terms & conditions"
              value={f.terms}
              onChangeText={(v) => set('terms', v)}
              multiline
              maxLength={5000}
              style={{ minHeight: 160 }}
              hint={`${f.terms.length}/5000`}
              error={err('terms')}
            />
          </Section>

          <Section title="Status">
            {STATUS_ORDER.map((k) => {
              const on = f.status === k;
              return (
                <Pressable
                  key={k}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={`${STATUS[k].label}. ${STATUS[k].hint}`}
                  onPress={() => set('status', k)}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                    padding: 12,
                    borderRadius: 14,
                    borderWidth: on ? 2 : 1,
                    borderColor: on ? c.limeText : c.line,
                    backgroundColor: on ? c.limeSoft : c.card,
                  }}>
                  <View
                    style={{
                      width: 20,
                      height: 20,
                      borderRadius: 10,
                      borderWidth: 2,
                      borderColor: on ? c.limeText : c.subtle,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}>
                    {on ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: c.limeText }} /> : null}
                  </View>
                  <View style={{ flex: 1, gap: 2 }}>
                    <T weight="semibold">{STATUS[k].label}</T>
                    <T size={12} color={c.dim}>
                      {STATUS[k].hint}
                    </T>
                  </View>
                </Pressable>
              );
            })}
          </Section>

          {apiError ? (
            <Card tone="orange">
              <T size={13} color={c.orange}>
                {apiError}
              </T>
            </Card>
          ) : null}

          {existing ? (
            <Button label="Save changes" loading={save.isPending} disabled={uploading} onPress={() => submit('chosen')} />
          ) : (
            <View style={{ gap: 10 }}>
              <Button
                label="Create tournament"
                kind={f.status === 'published' ? 'primary' : 'outline'}
                loading={pending === 'chosen'}
                disabled={uploading || save.isPending}
                onPress={() => submit('chosen')}
              />
              {f.status !== 'published' ? (
                <Button
                  label="Save and open for entries"
                  kind="lime"
                  loading={pending === 'open'}
                  disabled={uploading || save.isPending}
                  onPress={() => submit('open')}
                />
              ) : null}
            </View>
          )}
          {uploading ? (
            <T size={12} color={c.dim} align="center">
              Waiting for the cover photo to upload…
            </T>
          ) : null}
        </ScrollView>
      </KeyboardScreen>
    </View>
  );
}

function Section({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  const { c } = useTheme();
  return (
    <Card style={{ gap: 14 }}>
      <View style={{ gap: 2 }}>
        <T size={16} weight="semibold">
          {title}
        </T>
        {subtitle ? (
          <T size={12} color={c.dim}>
            {subtitle}
          </T>
        ) : null}
      </View>
      {children}
    </Card>
  );
}

function Choice({ label, error, children }: { label: string; error?: string | null; children: ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <T size={13} weight="medium" color={c.dim}>
        {label}
      </T>
      {children}
      {error ? (
        <T size={12} color={c.danger}>
          {error}
        </T>
      ) : null}
    </View>
  );
}
