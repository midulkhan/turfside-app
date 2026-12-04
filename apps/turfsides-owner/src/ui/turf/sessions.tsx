import { Copy } from 'lucide-react-native';
import { View } from 'react-native';

import { clock } from '@/lib/format';
import { isTime, lengthLabel, priceProblem, setFromFixed, setProblems, toMin, uid, typingProblem, type LengthPreset, type SetDraft, type SlotDraft } from '@/lib/pricing';
import { Button, Segments, T } from '@/ui/kit';
import { Switch } from '@/ui/switch';
import { confirmDelete } from '@/ui/confirm';
import { useTheme } from '@/ui/theme';

import { AddButton, DayChips, Group, Input, Problems, RangeHeadings, RangePriceRow, SectionCard, TimeInput, type EditorProps } from './bits';

const LENGTHS: { key: LengthPreset; label: string }[] = [
  { key: '60', label: '1 hour' },
  { key: '90', label: '1h 30m' },
  { key: '120', label: '2 hours' },
  { key: 'custom', label: 'Custom' },
];

const badTime = (v: string, tried: boolean) => !isTime(v) && (tried || v.length >= 5);

/** 3. Sessions: how the day is split into bookable sessions. */
export function Sessions(props: EditorProps) {
  const { d, up, err, at, section } = props;
  const { c } = useTheme();
  const tried = !!err('sets') || !!err('opens');

  const toCustom = () => up((x) => ({ mode: 'custom', sets: x.sets.length ? x.sets : [setFromFixed(x)] }));
  const setSet = (id: string, fn: (s: SetDraft) => Partial<SetDraft>) => up((x) => ({ sets: x.sets.map((s) => (s.id === id ? { ...s, ...fn(s) } : s)) }));
  const problems = d.mode === 'custom' ? setProblems(d) : [];

  return (
    <SectionCard title="Sessions" help="How the day is split into bookable sessions." onLayout={section('sessions')}>
      <Segments
        items={[
          { key: 'fixed', label: 'Keep same duration' },
          { key: 'custom', label: 'Custom sessions' },
        ]}
        value={d.mode}
        onChange={(m) => (m === 'custom' ? toCustom() : up(() => ({ mode: 'fixed' })))}
      />

      {d.mode === 'fixed' ? (
        <>
          <T size={13} color={c.dim}>
            1 hour, 90 minutes or any length, back to back from opening to closing.
          </T>
          <Group onLayout={at('opens')} error={err('opens') ?? err('closes')} hint="A closing time earlier than opening means after midnight (e.g. 6:00 AM – 2:00 AM).">
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <View style={{ flex: 1, gap: 6 }}>
                <T size={13} weight="medium" color={c.dim}>
                  Opens
                </T>
                <TimeInput label="Opens" value={d.opens} onChange={(opens) => up(() => ({ opens }))} error={badTime(d.opens, !!err('opens'))} />
                {isTime(d.opens) ? <Note text={clock(toMin(d.opens))} /> : null}
              </View>
              <View style={{ flex: 1, gap: 6 }}>
                <T size={13} weight="medium" color={c.dim}>
                  Closes
                </T>
                <TimeInput label="Closes" value={d.closes} onChange={(closes) => up(() => ({ closes }))} error={badTime(d.closes, !!err('closes'))} />
                {isTime(d.closes) ? <Note text={`${clock(toMin(d.closes))}${isTime(d.opens) && toMin(d.closes) <= toMin(d.opens) ? ' (next day)' : ''}`} /> : null}
              </View>
            </View>
          </Group>
          <Group label="Session length" onLayout={at('length')} error={err('length')}>
            <Segments items={LENGTHS} value={d.lengthPreset} onChange={(lengthPreset) => up((x) => ({ lengthPreset, lengthCustom: lengthPreset === 'custom' && !x.lengthCustom ? '75' : x.lengthCustom }))} />
            {d.lengthPreset === 'custom' ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Input
                  accessibilityLabel="Session length in minutes"
                  value={d.lengthCustom}
                  onChangeText={(t) => up(() => ({ lengthCustom: t.replace(/\D/g, '') }))}
                  keyboardType="number-pad"
                  maxLength={3}
                  placeholder="75"
                  error={!!err('length')}
                  style={{ width: 90, textAlign: 'center' }}
                />
                <T color={c.dim}>minutes{Number(d.lengthCustom) >= 30 ? ` (${lengthLabel(Number(d.lengthCustom))})` : ''}</T>
              </View>
            ) : null}
          </Group>
          <Group label="Break between sessions (min)" onLayout={at('break')} error={err('break')} hint="Time to clear the pitch. 0 for back to back.">
            <Input
              accessibilityLabel="Break between sessions in minutes"
              value={d.breakMin}
              onChangeText={(t) => up(() => ({ breakMin: t.replace(/\D/g, '') }))}
              keyboardType="number-pad"
              maxLength={2}
              placeholder="0"
              error={!!err('break')}
              style={{ width: 90, textAlign: 'center' }}
            />
          </Group>
        </>
      ) : (
        <>
          <T size={13} color={c.dim}>
            Make sets of sessions with their own prices (e.g. Normal, Ramadan) and switch which one is live.
          </T>
          <Group label="Day starts at" onLayout={at('opens')} error={err('opens')} hint="Session times earlier than this are after midnight.">
            <TimeInput label="Day starts at" value={d.opens} onChange={(opens) => up(() => ({ opens }))} error={badTime(d.opens, !!err('opens'))} style={{ width: 100 }} />
          </Group>
          <View style={{ gap: 12 }} onLayout={at('sets')}>
            {d.sets.map((s) => (
              <SetCard
                key={s.id}
                s={s}
                tried={tried}
                change={(fn) => setSet(s.id, fn)}
                duplicate={() =>
                  up((x) => ({
                    sets: [...x.sets, { ...s, id: uid('set'), name: `${s.name} copy`.slice(0, 40), live: false, slots: s.slots.map((y) => ({ ...y, id: uid('s') })) }],
                  }))
                }
                remove={() =>
                  confirmDelete({
                    title: `Delete ${s.name.trim() ? `“${s.name.trim()}”` : 'this set'}?`,
                    message: `Its ${s.slots.length} session${s.slots.length === 1 ? '' : 's'} and prices go too. Nothing changes for players until you save.`,
                    onConfirm: () => up((x) => ({ sets: x.sets.filter((y) => y.id !== s.id) })),
                  })
                }
                canDuplicate={d.sets.length < 8}
              />
            ))}
            {d.sets.length < 8 ? (
              <AddButton
                label="Add session set"
                onPress={() => up((x) => ({ sets: [...x.sets, { ...setFromFixed(x), name: x.sets.length ? '' : 'Normal', live: !x.sets.length }] }))}
              />
            ) : null}
          </View>
          <Problems items={problems} />
        </>
      )}
    </SectionCard>
  );
}

function Note({ text }: { text: string }) {
  const { c } = useTheme();
  return (
    <T size={12} color={c.dim}>
      {text}
    </T>
  );
}

function SetCard({
  s,
  tried,
  change,
  duplicate,
  remove,
  canDuplicate,
}: {
  s: SetDraft;
  tried: boolean;
  change: (fn: (s: SetDraft) => Partial<SetDraft>) => void;
  duplicate: () => void;
  remove: () => void;
  canDuplicate: boolean;
}) {
  const { c } = useTheme();
  const setSlot = (id: string, p: Partial<SlotDraft>) => change((x) => ({ slots: x.slots.map((y) => (y.id === id ? { ...y, ...p } : y)) }));
  const addSlot = () =>
    change((x) => {
      const last = x.slots.at(-1);
      const start = last && isTime(last.end) ? last.end : '18:00';
      const len = last && isTime(last.start) && isTime(last.end) ? (toMin(last.end) - toMin(last.start) + 1440) % 1440 || 60 : 60;
      const end = (toMin(start) + len) % 1440;
      return { slots: [...x.slots, { id: uid('s'), start, end: `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`, price: last?.price ?? '' }] };
    });

  return (
    <View style={{ borderWidth: 1, borderColor: s.live ? c.limeLine : c.line, backgroundColor: s.live ? c.limeSoft : c.bg, borderRadius: 14, padding: 12, gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Input
          accessibilityLabel="Set name"
          value={s.name}
          onChangeText={(name) => change(() => ({ name }))}
          placeholder="Set name, e.g., Ramadan"
          maxLength={40}
          error={tried && !s.name.trim()}
          style={{ flex: 1, fontSize: 15 }}
        />
        <View style={{ alignItems: 'center', gap: 2 }}>
          <Switch accessibilityLabel={`${s.name || 'Set'} is live`} value={s.live} onValueChange={(live) => change(() => ({ live }))} />
          <T size={11} weight="semibold" color={s.live ? c.limeText : c.dim}>
            {s.live ? 'Live' : 'Off'}
          </T>
        </View>
      </View>

      <View style={{ gap: 6 }}>
        <T size={13} weight="medium" color={c.dim}>
          Days it runs on
        </T>
        <DayChips value={s.days} onChange={(days) => change(() => ({ days }))} />
        <T size={12} color={c.dim}>
          {s.days.length ? 'Only on these days.' : 'None picked = all other days.'}
        </T>
      </View>

      <View style={{ gap: 8 }}>
        <RangeHeadings start="Start" end="End" price="Price per slot" />
        {s.slots.map((x) => {
          const pp = typingProblem(x.price) ?? (tried ? priceProblem(x.price, false) : null);
          return (
            <View key={x.id} style={{ gap: 4 }}>
              <RangePriceRow
                start={x.start}
                end={x.end}
                price={x.price}
                onChange={(p) => setSlot(x.id, p)}
                timeError={badTime(x.start, tried) || badTime(x.end, tried)}
                priceError={!!pp}
                pricePlaceholder="Standard"
                labels={{ start: 'Session start', end: 'Session end', price: 'Session price', remove: 'Remove session' }}
                onRemove={() =>
                  confirmDelete({
                    title: 'Remove this session?',
                    message: `${isTime(x.start) && isTime(x.end) ? `${clock(toMin(x.start))} – ${clock(toMin(x.end))}` : 'This session'} comes off ${s.name.trim() ? `“${s.name.trim()}”` : 'this set'}. Nothing changes for players until you save.`,
                    action: 'Remove',
                    onConfirm: () => change((y) => ({ slots: y.slots.filter((z) => z.id !== x.id) })),
                  })
                }
              />
              {pp ? (
                <T size={12} color={c.danger}>
                  {pp}
                </T>
              ) : null}
            </View>
          );
        })}
        {s.slots.length < 48 ? <AddButton label="Add session" onPress={addSlot} /> : null}
        <T size={12} color={c.dim}>
          Leave a price empty to use the standard price.
        </T>
      </View>

      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button small kind="outline" label="Duplicate set" disabled={!canDuplicate} icon={(fg) => <Copy size={15} color={fg} />} onPress={duplicate} style={{ flex: 1 }} />
        <Button small kind="danger" label="Delete set" onPress={remove} style={{ flex: 1 }} />
      </View>
    </View>
  );
}

