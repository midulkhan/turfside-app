import { Plus } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';

import { AMENITIES, MAX_POLICY, MAX_RULES } from '@/lib/pricing';
import { Button, Field, T } from '@/ui/kit';
import { Switch } from '@/ui/switch';
import { confirmDelete } from '@/ui/confirm';
import { useTheme } from '@/ui/theme';

import { AddButton, Chip, Group, Input, RemoveButton, SectionCard, type EditorProps } from './bits';

/** 5. Facilities & rules. */
export function Facilities({ d, up, err, at, section }: EditorProps) {
  const { c } = useTheme();
  const [adding, setAdding] = useState(false);
  const [custom, setCustom] = useState('');
  const extra = d.amenities.filter((a) => !AMENITIES.includes(a));
  const toggle = (a: string) => up((x) => ({ amenities: x.amenities.includes(a) ? x.amenities.filter((y) => y !== a) : [...x.amenities, a] }));
  const addCustom = () => {
    const a = custom.trim();
    if (a.length >= 2 && !d.amenities.includes(a)) up((x) => ({ amenities: [...x.amenities, a] }));
    setCustom('');
    setAdding(false);
  };

  return (
    <SectionCard title="Facilities & rules" onLayout={section('facilities')}>
      <Group label="Facilities" onLayout={at('amenities')} error={err('amenities')}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {[...AMENITIES, ...extra].map((a) => (
            <Chip key={a} label={a} on={d.amenities.includes(a)} onPress={() => toggle(a)} />
          ))}
          {!adding ? <AddChip onPress={() => setAdding(true)} /> : null}
        </View>
        {adding ? (
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
            <Input
              autoFocus
              accessibilityLabel="New facility"
              value={custom}
              onChangeText={setCustom}
              placeholder="e.g., Rooftop"
              maxLength={40}
              onSubmitEditing={addCustom}
              returnKeyType="done"
              style={{ flex: 1 }}
            />
            <Button small label="Add" onPress={addCustom} disabled={custom.trim().length < 2} />
            <Button small kind="ghost" label="Cancel" onPress={() => (setAdding(false), setCustom(''))} />
          </View>
        ) : null}
      </Group>

      <Group label="Arena rules" onLayout={at('rules')} error={err('rules')} right={<T size={12} color={c.dim} tabular>{d.rules.length}/{MAX_RULES}</T>}>
        {d.rules.length === 0 ? (
          <T size={13} color={c.subtle}>
            No rules yet. e.g. “Only turf boots or trainers on the pitch.”
          </T>
        ) : null}
        {d.rules.map((r, i) => (
          <View key={i} style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
            <Input
              accessibilityLabel={`Rule ${i + 1}`}
              value={r}
              onChangeText={(t) => up((x) => ({ rules: x.rules.map((y, j) => (j === i ? t : y)) }))}
              placeholder="Turf shoes or sneakers only on the field."
              maxLength={120}
              error={!!err('rules') && r.trim().length < 2}
              style={{ flex: 1 }}
            />
            <RemoveButton
              label="Remove rule"
              onPress={() => {
                const drop = () => up((x) => ({ rules: x.rules.filter((_, j) => j !== i) }));
                // An empty rule goes without asking; one with words in it asks first.
                if (!r.trim()) return drop();
                confirmDelete({ title: 'Remove this rule?', message: `“${r.trim()}”`, action: 'Remove', onConfirm: drop });
              }}
            />
          </View>
        ))}
        {d.rules.length < MAX_RULES ? <AddButton label="Add rule" onPress={() => up((x) => ({ rules: [...x.rules, ''] }))} /> : null}
      </Group>
    </SectionCard>
  );
}

function AddChip({ onPress }: { onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Button small kind="outline" label="Add" icon={<Plus size={14} color={c.text} />} onPress={onPress} style={{ minHeight: 40, borderRadius: 999 }} />
  );
}

const POLICY_SUGGESTIONS = ['Free cancellation up to 24 hours before kick-off.', 'Full refund if the turf cancels because of rain or maintenance.'];

/** 6. Refund & cancellation policy. */
export function Policy({ d, up, err, at, section }: EditorProps) {
  const { c } = useTheme();
  return (
    <SectionCard
      title="Refund & cancellation policy"
      help="Shown at checkout. App bookings can be cancelled by players up to 24 hours before kick-off for a full refund."
      onLayout={section('policy')}
    >
      <Group onLayout={at('policy')}>
        <Field
          label="Your policy"
          value={d.policy}
          onChangeText={(policy) => up(() => ({ policy }))}
          multiline
          maxLength={MAX_POLICY}
          placeholder="Free cancellation up to 24 hours before start time."
          error={err('policy')}
        />
        <T size={12} color={c.dim} align="right" tabular>
          {d.policy.length}/{MAX_POLICY}
        </T>
      </Group>
      <View style={{ gap: 6 }}>
        <T size={12} weight="medium" color={c.dim}>
          Quick insert
        </T>
        {POLICY_SUGGESTIONS.map((s) => {
          const has = d.policy.includes(s);
          return (
            <Button
              key={s}
              small
              kind="outline"
              disabled={has}
              icon={<Plus size={14} color={c.text} />}
              label={s}
              onPress={() => up((x) => ({ policy: [x.policy.trim(), s].filter(Boolean).join(' ').slice(0, MAX_POLICY) }))}
              style={{ justifyContent: 'flex-start', minHeight: 44, paddingVertical: 8 }}
            />
          );
        })}
      </View>
    </SectionCard>
  );
}

/**
 * 7. Listing: the Published switch. A published turf can be unpublished (back to a draft) or have
 * its bookings paused, but never deleted: only drafts can be deleted (in the step-by-step form).
 */
export function Listing({ d, up, section }: EditorProps) {
  const { c } = useTheme();
  return (
    <SectionCard title="Listing" onLayout={section('listing')}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ flex: 1 }}>
          <T weight="semibold">Published</T>
          <T size={12} color={c.dim}>
            {d.published ? 'Players can find and book this turf in the app.' : 'Unpublished: hidden from players. Save to apply.'}
          </T>
        </View>
        <Switch accessibilityLabel="Published" value={d.published} onValueChange={(published) => up(() => ({ published }))} />
      </View>
      <T size={12} color={c.dim} style={{ borderTopWidth: 1, borderTopColor: c.line, paddingTop: 12 }}>
        To stop bookings for a while, turn off “Accepting bookings” at the top. Published turfs can’t be deleted; bookings and history stay with the turf.
      </T>
    </SectionCard>
  );
}
