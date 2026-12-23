import { useState } from 'react';
import { Pressable, View, type StyleProp, type ViewStyle } from 'react-native';

import { clock } from '@/lib/format';
import { Button, Sheet, T } from '@/ui/kit';
import { useTheme } from '@/ui/theme';

const HOURS = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const MINUTES = [0, 15, 30, 45];
const minutesOf = (v: string) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? Number(v.slice(0, 2)) * 60 + Number(v.slice(3)) : null);
const two = (n: number) => String(n).padStart(2, '0');

/** "18:00" → "6:00 PM"; anything that isn't a time gives ''. */
export const timeText = (v: string) => {
  const m = minutesOf(v);
  return m == null ? '' : clock(m);
};

/**
 * Pick a time by tapping the hour, the minutes and AM/PM, shown the way people say it (6:00 PM).
 * The value stays "HH:MM" (24-hour), what the server takes.
 */
export function TimeField({
  label,
  value,
  onChange,
  error,
  hint,
  bare,
  hideLabel,
  style,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string | boolean | null;
  hint?: string;
  /** No border or fill, for a field inside a shared bordered strip. */
  bare?: boolean;
  /** The label is already written beside it; screen readers still hear it. */
  hideLabel?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const shown = timeText(value);
  return (
    <View style={[{ gap: 6 }, style]}>
      {hideLabel || bare ? null : (
        <T size={13} weight="medium" color={c.dim}>
          {label}
        </T>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${shown || 'not set'}`}
        accessibilityHint="Opens the time picker"
        onPress={() => setOpen(true)}
        style={({ pressed }) => ({
          minHeight: bare ? 44 : 48,
          borderRadius: bare ? 0 : 14,
          borderWidth: bare ? 0 : 1,
          borderColor: error ? c.danger : c.line,
          backgroundColor: bare ? 'transparent' : c.card,
          paddingHorizontal: bare ? 0 : 14,
          justifyContent: 'center',
          alignItems: bare ? 'center' : 'flex-start',
          opacity: pressed ? 0.7 : 1,
        })}>
        <T size={bare ? 13 : 15} color={shown ? (error && bare ? c.danger : c.text) : c.subtle} numberOfLines={1}>
          {shown || 'Pick time'}
        </T>
      </Pressable>
      {typeof error === 'string' && error ? (
        <T size={12} color={c.danger}>
          {error}
        </T>
      ) : hint ? (
        <T size={12} color={c.dim}>
          {hint}
        </T>
      ) : null}
      {open ? <Picker label={label} value={minutesOf(value) ?? 18 * 60} onClose={() => setOpen(false)} onDone={onChange} /> : null}
    </View>
  );
}

function Picker({ label, value, onClose, onDone }: { label: string; value: number; onClose: () => void; onDone: (v: string) => void }) {
  const [h, setH] = useState(Math.floor(value / 60) % 12 || 12);
  const [m, setM] = useState(value % 60);
  const [pm, setPm] = useState(value >= 720);
  // A time saved earlier can have other minutes (6:10): keep it on offer.
  const minutes = [...new Set([...MINUTES, value % 60])].sort((a, b) => a - b);
  const total = (h % 12) * 60 + (pm ? 720 : 0) + m;
  return (
    <Sheet visible onClose={onClose} title={`${label}: ${clock(total)}`}>
      <Grid label="Hour" items={HOURS.map((x) => ({ key: x, text: String(x) }))} value={h} onPick={setH} cols={6} />
      <Grid label="Minutes" items={minutes.map((x) => ({ key: x, text: `:${two(x)}` }))} value={m} onPick={setM} cols={minutes.length} />
      <Grid
        label="Morning or evening"
        items={[
          { key: 0, text: 'AM' },
          { key: 1, text: 'PM' },
        ]}
        value={pm ? 1 : 0}
        onPick={(x) => setPm(x === 1)}
        cols={2}
      />
      <Button
        label={`Set ${clock(total)}`}
        onPress={() => {
          onDone(`${two(Math.floor(total / 60))}:${two(total % 60)}`);
          onClose();
        }}
      />
    </Sheet>
  );
}

function Grid({ label, items, value, onPick, cols }: { label: string; items: { key: number; text: string }[]; value: number; onPick: (k: number) => void; cols: number }) {
  const { c, dark } = useTheme();
  const rows = Array.from({ length: Math.ceil(items.length / cols) }, (_, r) => items.slice(r * cols, (r + 1) * cols));
  return (
    <View accessibilityLabel={label} style={{ gap: 8 }}>
      {rows.map((row, i) => (
        <View key={i} style={{ flexDirection: 'row', gap: 8 }}>
          {row.map((it) => {
            const on = it.key === value;
            return (
              <Pressable
                key={it.key}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                onPress={() => onPick(it.key)}
                style={{
                  flex: 1,
                  minHeight: 46,
                  borderRadius: 12,
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderWidth: 1,
                  borderColor: on ? 'transparent' : c.line,
                  backgroundColor: on ? (dark ? c.lime : c.hero) : c.card,
                }}>
                <T size={15} weight="semibold" color={on ? (dark ? c.onLime : '#ffffff') : c.text}>
                  {it.text}
                </T>
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}
