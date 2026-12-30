import { useQuery } from '@tanstack/react-query';
import { CalendarDays, Check, Search } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

import {
  Block,
  CostRow,
  FieldLabel,
  FormError,
  HowItWorks,
  LEVELS,
  LinkButton,
  Panel,
  PhoneConsent,
  PillChoice,
  SelectField,
  Summary,
  TeamNameField,
  usePhoneShare,
} from '@/components/games/bits';
import { Button } from '@/components/ui/button';
import { CalendarModal } from '@/components/ui/calendar';
import { Chip } from '@/components/ui/chip';
import { Input } from '@/components/ui/input';
import { Photo } from '@/components/ui/photo';
import { PressableScale } from '@/components/ui/pressable-scale';
import { Text } from '@/components/ui/text';
import * as api from '@/features/api/client';
import { useOpenChallenge, useVenue } from '@/features/api/queries';
import { ApiError, type Challenge, type MatchLevel, type Sport, type VenueSummary } from '@/features/api/types';
import { useAppConfig } from '@/features/api/realtime';
import { useIdempotency, useNow } from '@/features/games/hooks';
import { useSession } from '@/features/session/session';
import { gameText, MIN_RANGE, OPEN_AHEAD_MS, RANGES, rangeText, shortDay, sideText, SPORT_SIZES, TIME_STEPS } from '@/lib/games';
import { formatDistance } from '@/lib/geo';
import { haptic } from '@/lib/haptics';
import { SPORT_LABEL, sportsOf } from '@/lib/sports';
import { addDays, dayOfMonth, dhakaInstant, dhakaToday, formatClock, formatDay, weekday, type DayKey } from '@/lib/time';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { createStyles } from '@/theme/styles';
import { colors, radius, space } from '@/theme/tokens';

const SPORTS: Sport[] = ['football', 'cricket', 'badminton'];
const TOO_SOON = 'That time is too soon. Pick a range that ends at least two hours from now, or another day.';
const LAST_STEP = TIME_STEPS[TIME_STEPS.length - 1];
type Turf = Pick<VenueSummary, 'id' | 'name' | 'area' | 'photo' | 'sports' | 'ref'> & { distanceKm?: number | null };

/**
 * Host a game · Without a booking: ask for an opponent with a turf, a day and the time your team is
 * free, before booking anything. Once a team is accepted, the host books a session that starts in that
 * time and the request becomes a game. `turfId`: already picked (from a turf page).
 */
export function HostOpen({ turfId, onOpened }: { turfId?: string; onOpened: (c: Challenge) => void }) {
  const now = useNow();
  const today = dhakaToday(now);
  const [dayPick, setDay] = useState<DayKey | null>(null);
  const day = dayPick && dayPick >= today ? dayPick : today;
  const [calendar, setCalendar] = useState(false);
  const later = day > addDays(today, 6);
  const horizon = useAppConfig().data?.horizonDays ?? 60; // as far ahead as turfs can be booked
  const [from, setFrom] = useState(19 * 60);
  const [to, setTo] = useState(22 * 60);
  const [picked, setPicked] = useState<Turf | null>(null);
  const [changed, setChanged] = useState(false); // "Change turf": the preset no longer counts
  const [sportPick, setSport] = useState<Sport>('football');
  const [sizePick, setSize] = useState('5-a-side');
  const [level, setLevel] = useState<MatchLevel>('casual');
  const [teamName, setTeamName] = useState('');
  const [percent, setPercent] = useState<50 | 0>(50);
  const [err, setErr] = useState<string | null>(null);
  const phone = usePhoneShare();
  const key = useIdempotency();
  const open = useOpenChallenge();

  const preset = useVenue(turfId ?? '', !!turfId);
  const presetOk = !changed && preset.data && !preset.data.bookingPaused ? preset.data : null;
  const turf: Turf | null = picked ?? presetOk;
  // One of the turf's sports (its first when the one picked isn't), and a size made for that sport.
  const sports = turf ? sportsOf(turf) : SPORTS;
  const sport = sports.includes(sportPick) ? sportPick : sports[0];
  const size = SPORT_SIZES[sport].includes(sizePick) ? sizePick : SPORT_SIZES[sport][0];

  const tooSoon = dhakaInstant(day, Math.max(from, to - MIN_RANGE)) - now < OPEN_AHEAD_MS;
  const clear = () => setErr(null);
  const setRange = (f: number, t: number) => {
    setFrom(f);
    setTo(t);
    clear();
  };

  const send = () => {
    const problem =
      to - from < MIN_RANGE
        ? 'Give a time range of at least an hour.'
        : tooSoon
          ? TOO_SOON
          : !turf
            ? 'Pick a turf.'
            : teamName.trim().length < 2
              ? 'Give your team a name.'
              : !phone.agreed
                ? 'Tick the box so the team you accept can call you.'
                : !phone.ok
                  ? 'Enter a valid Bangladesh mobile number.'
                  : null;
    setErr(problem);
    if (problem || !turf) return haptic.error();
    open.mutate(
      {
        key: key.get(),
        venueId: turf.id,
        day,
        from,
        to,
        sport,
        format: size,
        level,
        teamName: teamName.trim(),
        opponentPercent: percent,
        contactPhone: phone.value,
      },
      {
        onSuccess: (c) => {
          key.done();
          haptic.success();
          onOpened(c);
        },
        onError: (e) => {
          // A dropped connection keeps the key, so trying again can't open it twice.
          if (!(e instanceof ApiError) || e.code !== 'network') key.done();
          haptic.error();
          setErr(e.message);
        },
      },
    );
  };

  return (
    <>
      <Block title="1. Pick the turf" sub={turf ? undefined : 'Search by turf name, area or turf ID.'}>
        {turf ? (
          <View style={styles.gap2}>
            <TurfRow v={turf} on />
            <LinkButton
              label="Change turf"
              onPress={() => {
                setPicked(null);
                setChanged(true);
              }}
            />
          </View>
        ) : turfId && !changed && preset.isPending ? (
          <ActivityIndicator color={colors.ink} />
        ) : (
          <TurfSearch
            note={turfId && !changed && preset.data?.bookingPaused ? `${preset.data.name} isn’t taking bookings right now. Pick another turf.` : undefined}
            onPick={(v) => {
              setPicked(v);
              clear();
            }}
          />
        )}
      </Block>

      <Block title="2. Pick a day" sub="Pick one of the next days, or any date from the calendar.">
        <View style={styles.days} accessibilityRole="radiogroup" accessibilityLabel="Day">
          {Array.from({ length: 7 }, (_, i) => addDays(today, i)).map((d) => {
            const on = d === day;
            return (
              <PressableScale
                key={d}
                scaleTo={0.94}
                accessibilityRole="radio"
                accessibilityState={{ selected: on }}
                accessibilityLabel={formatDay(d, { year: false })}
                onPress={() => {
                  haptic.select();
                  setDay(d);
                  clear();
                }}
                style={[styles.day, on && styles.dayOn]}>
                <DayText d={d} today={today} on={on} />
              </PressableScale>
            );
          })}
          {/* The eighth tile: any other date. Once picked, it shows that date. */}
          <PressableScale
            scaleTo={0.94}
            accessibilityRole="button"
            accessibilityState={{ selected: later }}
            accessibilityLabel={later ? `${formatDay(day, { year: false })}. Change date` : 'Pick another date from the calendar'}
            onPress={() => {
              haptic.select();
              setCalendar(true);
            }}
            style={[styles.day, styles.dayMore, later && styles.dayOn]}>
            {later ? (
              <DayText d={day} today={today} on />
            ) : (
              <>
                <CalendarDays size={22} color={colors.text} strokeWidth={1.9} />
                <Text variant="caption" color={colors.text}>
                  Calendar
                </Text>
              </>
            )}
          </PressableScale>
        </View>
        <CalendarModal
          visible={calendar}
          title="Pick a day"
          value={[day]}
          min={today}
          max={addDays(today, horizon)}
          onConfirm={([d]) => {
            if (!d) return;
            setDay(d);
            clear();
          }}
          onClose={() => setCalendar(false)}
        />
      </Block>

      <Block title="3. When can your team play?" sub="When your team is free. Teams see this time, and you book the session you want later.">
        <View style={styles.chips}>
          {RANGES.map((r) => (
            <Chip key={r.key} label={r.label} tone="dark" active={r.from === from && r.to === to} onPress={() => setRange(r.from, r.to)} />
          ))}
        </View>
        <View style={styles.times}>
          <SelectField
            style={styles.flex}
            label="From"
            options={TIME_STEPS.filter((t) => t < 1440 && t <= LAST_STEP - MIN_RANGE).map((t) => ({ value: String(t), label: formatClock(t) }))}
            value={String(from)}
            onChange={(v) => {
              const f = Number(v);
              setRange(f, to - f >= MIN_RANGE ? to : Math.min(f + 180, LAST_STEP));
            }}
          />
          <SelectField
            style={styles.flex}
            label="To"
            options={TIME_STEPS.filter((t) => t >= from + MIN_RANGE).map((t) => ({ value: String(t), label: `${formatClock(t)}${t > 1440 ? ' (next day)' : ''}` }))}
            value={String(to)}
            onChange={(v) => setRange(from, Number(v))}
          />
        </View>
        {tooSoon ? (
          <View style={styles.warn} accessibilityRole="alert">
            <Text variant="labelStrong" color={colors.warningText}>
              {TOO_SOON}
            </Text>
          </View>
        ) : null}
      </Block>

      <HowItWorks
        steps={[
          { title: 'Open a request', body: 'Teams see it in the Opponents list.' },
          { title: 'Pick your opponent', body: 'Teams challenge you. You accept one.' },
          {
            title: 'Book the slot',
            body: `Book any session at the turf that starts in your time. ${percent ? 'The other team pays half at the turf.' : 'You pay the turf.'}`,
          },
        ]}
      />

      <Panel title="4. Your team" sub="This is what other teams see.">
        <View style={styles.gap2}>
          <SelectField dark label="Sport" options={sports.map((s) => ({ value: s, label: SPORT_LABEL[s] }))} value={sport} onChange={setSport} />
          {turf && sports.length === 1 ? (
            <Text variant="caption" color={colors.textOnDarkMuted}>
              {turf.name} only takes {SPORT_LABEL[sport].toLowerCase()} bookings.
            </Text>
          ) : null}
        </View>
        <TeamNameField
          label="Team name"
          value={teamName}
          onChange={(v) => {
            setTeamName(v);
            clear();
          }}
          placeholder="E.g. Banani Strikers"
        />
        <View style={styles.times}>
          <SelectField dark style={styles.flex} label="Match size" options={SPORT_SIZES[sport].map((s) => ({ value: s, label: sideText(s) }))} value={size} onChange={setSize} />
          <SelectField dark style={styles.flex} label="Level" options={LEVELS} value={level} onChange={setLevel} />
        </View>
        <FieldLabel>Turf cost</FieldLabel>
        <PillChoice
          label="Turf cost"
          options={[
            { value: 50, label: 'Split it 50/50' },
            { value: 0, label: 'I’ll pay it all' },
          ]}
          value={percent}
          onChange={(v) => setPercent(v as 50 | 0)}
        />
        <PhoneConsent phone={phone} onChange={clear} text={(n) => `Share ${n} with the captain of the team I accept`} />
        <Summary
          rows={[
            ['Day', shortDay(day)],
            ['Time', rangeText(from, to)],
            ['Turf', turf?.name ?? 'Not picked yet'],
            ['Game', gameText(sport, size)],
          ]}
        />
        <CostRow title="The other team pays" sub={percent ? 'Of the slot price, to you at the turf' : 'You pay the turf'} value={percent ? 'Half' : 'Free'} />
        <Text variant="label" color={colors.textOnDarkMuted}>
          No slot is held yet. You book one after you accept a team.
        </Text>
        <FormError text={err} />
        <Button label="Open request" onPress={send} loading={open.isPending} />
      </Panel>
    </>
  );
}

/**
 * Turfs are searched, never listed: from 2 letters (or 3 digits of a turf ID), once typing pauses. Each
 * search is remembered for 5 minutes and a newer one cancels the one before.
 */
function TurfSearch({ onPick, note }: { onPick: (v: Turf) => void; note?: string }) {
  const { place, placeSet } = useSession();
  const [text, setText] = useState('');
  const typed = text.trim();
  const q = useDebouncedValue(typed, 400);
  const term = q.length >= 2 && !/^\d{1,2}$/.test(q) ? q : '';
  const found = useQuery({
    queryKey: ['turf-search', term.toLowerCase(), place.lat, place.lng],
    queryFn: ({ signal }) => api.searchTurfs({ lat: place.lat, lng: place.lng, q: term }, signal),
    enabled: !!term,
    staleTime: 5 * 60_000,
    gcTime: 5 * 60_000,
    retry: false,
  });
  // Turfs that take bookings.
  const list = useMemo(
    () => (term && found.data ? [...found.data.near, ...found.data.further].filter((v) => v.formats.length > 0 && !v.bookingPaused).slice(0, 6) : null),
    [term, found.data],
  );
  const busy = (!!term && found.isFetching) || (typed.length >= 2 && typed !== q);
  return (
    <View style={styles.gap3}>
      {note ? (
        <View style={styles.warn}>
          <Text variant="labelStrong" color={colors.warningText}>
            {note}
          </Text>
        </View>
      ) : null}
      <Input
        icon={Search}
        placeholder="Start typing a turf name"
        accessibilityLabel="Search turfs"
        value={text}
        onChangeText={setText}
        autoCorrect={false}
        maxLength={60}
        returnKeyType="search"
        trailing={busy ? <ActivityIndicator color={colors.ink} /> : null}
      />
      {found.isError && term ? (
        <Text variant="label" color={colors.danger}>
          {found.error instanceof ApiError && found.error.code === 'rate_limited'
            ? 'You searched a lot in a short time. Wait a moment and try again.'
            : 'Couldn’t search turfs. Check your connection and try again.'}
        </Text>
      ) : list?.length ? (
        <View style={styles.gap2}>
          {list.map((v) => (
            <TurfRow key={v.id} v={placeSet ? v : { ...v, distanceKm: null }} onPress={() => onPick(placeSet ? v : { ...v, distanceKm: null })} />
          ))}
        </View>
      ) : (
        <Text variant="label" color={colors.textMuted}>
          {list ? `No turf matches “${term}”.` : 'Type at least 2 letters to find a turf.'}
        </Text>
      )}
    </View>
  );
}

function TurfRow({ v, on, onPress }: { v: Turf; on?: boolean; onPress?: () => void }) {
  const where = [v.area, v.distanceKm != null ? formatDistance(v.distanceKm) : null].filter(Boolean).join(', ');
  return (
    <PressableScale
      scaleTo={0.985}
      disabled={!onPress}
      onPress={() => {
        haptic.select();
        onPress?.();
      }}
      accessibilityRole="radio"
      accessibilityState={{ selected: !!on }}
      style={[styles.turf, on && styles.turfOn]}>
      <Photo source={v.photo} style={styles.turfPhoto} recyclingKey={v.id} />
      <View style={styles.turfText}>
        <Text variant="bodyStrong">{v.name}</Text>
        <Text variant="label" color={colors.textMuted}>
          {[sportsOf(v).map((s) => SPORT_LABEL[s]).join(', '), where, v.ref].filter(Boolean).join(' · ')}
        </Text>
      </View>
      <View style={[styles.tick, on && styles.tickOn]}>{on ? <Check size={15} color={colors.charcoal} strokeWidth={3} /> : null}</View>
    </PressableScale>
  );
}

function DayText({ d, today, on }: { d: DayKey; today: DayKey; on: boolean }) {
  return (
    <>
      <Text variant="caption" color={on ? colors.textOnDark : colors.textMuted}>
        {d === today ? 'Today' : weekday(d)}
      </Text>
      <Text variant="h3" color={on ? colors.lime : colors.text}>
        {dayOfMonth(d)}
      </Text>
      <Text variant="caption" color={on ? colors.textOnDark : colors.textMuted}>
        {formatDay(d, { year: false }).split(' ')[2]}
      </Text>
    </>
  );
}

const styles = createStyles(() => ({
  flex: { flex: 1, minWidth: 0 },
  gap2: { gap: space[2] },
  gap3: { gap: space[3] },
  days: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  day: {
    flexGrow: 1,
    flexBasis: '21%',
    minHeight: 76,
    paddingVertical: space[2],
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayMore: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.borderStrong, gap: space[1] },
  dayOn: { backgroundColor: colors.inverse, borderColor: colors.inverse, gap: 0 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  times: { flexDirection: 'row', gap: space[3] },
  warn: { backgroundColor: colors.warningSoft, borderRadius: radius.md, borderWidth: 1, borderColor: colors.warningLine, padding: space[3] },
  turf: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    padding: space[2],
    paddingRight: space[3],
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  turfOn: { borderColor: colors.ink, borderWidth: 1.5 },
  turfPhoto: { width: 64, height: 64, borderRadius: radius.md },
  turfText: { flex: 1, minWidth: 0, gap: 2 },
  tick: { width: 26, height: 26, borderRadius: 13, borderWidth: 1.5, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
  tickOn: { backgroundColor: colors.lime, borderColor: colors.lime },
}));
