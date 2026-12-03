import { Plus, Trash2 } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { Pressable, ScrollView, TextInput, View, type LayoutChangeEvent, type StyleProp, type TextInputProps, type TextStyle, type ViewStyle } from 'react-native';

import type { Weekday } from '@/api/types';
import { DAY_SHORT, WEEKDAYS, normalizeTime, type Draft, type FieldKey, type Section } from '@/lib/pricing';
import { Card, T } from '@/ui/kit';
import { font, useTheme } from '@/ui/theme';


/** One editor section: a card with its title and help line. */
export function SectionCard({ title, help, children, onLayout }: { title: string; help?: string; children: ReactNode; onLayout?: (e: LayoutChangeEvent) => void }) {
  const { c } = useTheme();
  return (
    <View onLayout={onLayout}>
      <Card style={{ gap: 14 }}>
        <View style={{ gap: 2 }}>
          <T size={17} weight="semibold">
            {title}
          </T>
          {help ? (
            <T size={13} color={c.dim}>
              {help}
            </T>
          ) : null}
        </View>
        {children}
      </Card>
    </View>
  );
}

/** A labelled group inside a section (records its position for "scroll to the problem"). */
export function Group({ label, hint, error, children, onLayout, right }: { label?: string; hint?: string; error?: string | null; children: ReactNode; onLayout?: (e: LayoutChangeEvent) => void; right?: ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={{ gap: 8 }} onLayout={onLayout}>
      {label || right ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {label ? (
            <T size={13} weight="medium" color={c.dim} style={{ flex: 1 }}>
              {label}
            </T>
          ) : null}
          {right}
        </View>
      ) : null}
      {children}
      {error ? (
        <T size={12} color={c.danger}>
          {error}
        </T>
      ) : hint ? (
        <T size={12} color={c.dim}>
          {hint}
        </T>
      ) : null}
    </View>
  );
}

/** A toggle chip (pitch sizes, facilities). */
export function Chip({ label, on, onPress, small }: { label: string; on: boolean; onPress: () => void; small?: boolean }) {
  const { c, dark } = useTheme();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      onPress={onPress}
      hitSlop={small ? 4 : 0}
      style={({ pressed }) => ({
        minHeight: small ? 34 : 40,
        minWidth: small ? 42 : undefined,
        paddingHorizontal: small ? 8 : 14,
        borderRadius: 999,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: on ? (dark ? c.lime : c.hero) : c.card,
        borderWidth: 1,
        borderColor: on ? 'transparent' : c.line,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <T size={13} weight="semibold" color={on ? (dark ? c.onLime : '#ffffff') : c.dim}>
        {label}
      </T>
    </Pressable>
  );
}

/** Weekday chips Sun–Sat in one row that scrolls sideways (never wraps onto a second line). */
export function DayChips({ value, onChange }: { value: Weekday[]; onChange: (d: Weekday[]) => void }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 6, paddingRight: 4 }}>
      {WEEKDAYS.map((d) => {
        const on = value.includes(d);
        return <Chip key={d} small label={DAY_SHORT[d]} on={on} onPress={() => onChange(on ? value.filter((x) => x !== d) : WEEKDAYS.filter((x) => x === d || value.includes(x)))} />;
      })}
    </ScrollView>
  );
}

/**
 * A compact input (times, prices, minutes) for rows. `bare`: no border or fill, for fields that sit
 * inside a shared bordered strip. Android's extra font padding is off so short fields don't clip.
 */
export function Input({ error, bare, style, ...rest }: TextInputProps & { error?: boolean; bare?: boolean }) {
  const { c } = useTheme();
  return (
    <TextInput
      placeholderTextColor={c.subtle}
      {...rest}
      style={[
        {
          minHeight: 44,
          borderRadius: bare ? 0 : 12,
          borderWidth: bare ? 0 : 1,
          borderColor: error ? c.danger : c.line,
          backgroundColor: bare ? 'transparent' : c.card,
          paddingHorizontal: bare ? 0 : 12,
          paddingVertical: 0,
          includeFontPadding: false,
          textAlignVertical: 'center',
          fontFamily: font.regular,
          fontSize: 15,
          color: c.text,
        },
        style,
      ]}
    />
  );
}

/** "HH:MM" text field: tidies "6" → "06:00" and "1930" → "19:30" when you leave it. */
export function TimeInput({
  value,
  onChange,
  error,
  label,
  style,
  bare,
}: {
  value: string;
  onChange: (v: string) => void;
  error?: boolean;
  label: string;
  style?: StyleProp<TextStyle>;
  bare?: boolean;
}) {
  return (
    <Input
      bare={bare}
      accessibilityLabel={label}
      value={value}
      onChangeText={onChange}
      onBlur={() => {
        const n = normalizeTime(value);
        if (n !== value) onChange(n);
      }}
      placeholder="HH:MM"
      keyboardType="numbers-and-punctuation"
      maxLength={5}
      error={error}
      style={[{ textAlign: 'center', minWidth: bare ? 0 : 72, fontVariant: ['tabular-nums'] }, style]}
    />
  );
}

/** Taka input with a ৳ prefix. */
export function TakaInput({ value, onChange, error, label, placeholder, style }: { value: string; onChange: (v: string) => void; error?: boolean; label: string; placeholder?: string; style?: StyleProp<ViewStyle> }) {
  const { c } = useTheme();
  return (
    <View style={[{ flexDirection: 'row', alignItems: 'center' }, style]}>
      <View style={{ position: 'absolute', left: 12, zIndex: 1 }} pointerEvents="none">
        <T size={15} color={c.dim}>
          ৳
        </T>
      </View>
      <Input
        accessibilityLabel={label}
        value={value}
        onChangeText={onChange}
        placeholder={placeholder ?? '1500'}
        keyboardType="decimal-pad"
        maxLength={7}
        error={error}
        style={{ flex: 1, paddingLeft: 28 }}
      />
    </View>
  );
}

export function IconButton({ label, onPress, children, disabled, tone }: { label: string; onPress: () => void; children: ReactNode; disabled?: boolean; tone?: 'danger' }) {
  const { c } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      hitSlop={6}
      onPress={onPress}
      style={({ pressed }) => ({
        width: 40,
        height: 40,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: pressed ? c.muted : tone === 'danger' ? c.dangerSoft : c.chip,
        opacity: disabled ? 0.4 : 1,
      })}
    >
      {children}
    </Pressable>
  );
}

/** Just the red trash icon (no box); callers confirm before removing. */
export function RemoveButton({ label, onPress }: { label: string; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => ({ width: 32, height: 44, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.5 : 1 })}
    >
      <Trash2 size={19} color={c.danger} />
    </Pressable>
  );
}

/** "+ Add …" text button. */
export function AddButton({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  const { c } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 44,
        borderRadius: 12,
        borderWidth: 1,
        borderStyle: 'dashed',
        borderColor: c.dash,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        opacity: disabled ? 0.4 : pressed ? 0.7 : 1,
      })}
    >
      <Plus size={16} color={c.text} />
      <T size={14} weight="semibold">
        {label}
      </T>
    </Pressable>
  );
}

/** A list of problems under a section. */
export function Problems({ items }: { items: string[] }) {
  const { c } = useTheme();
  if (!items.length) return null;
  return (
    <Card tone="orange" style={{ gap: 4, padding: 12 }}>
      {items.map((p) => (
        <T key={p} size={13} color={c.orange}>
          • {p}
        </T>
      ))}
    </Card>
  );
}

/** Small grey note. */
export function Note({ children }: { children: ReactNode }) {
  const { c } = useTheme();
  return (
    <T size={12} color={c.dim}>
      {children}
    </T>
  );
}

/** What each editor section gets from the screen. */
export type EditorProps = {
  d: Draft;
  /** Change the draft (gets the latest draft, returns the fields that change). */
  up: (fn: (d: Draft) => Partial<Draft>) => void;
  /** The problem to show on a field (after the first Save, or from the API). */
  err: (k: FieldKey) => string | undefined;
  /** onLayout for a field's group, so Save can scroll to it. */
  at: (k: FieldKey) => (e: LayoutChangeEvent) => void;
  /** onLayout for the section card. */
  section: (s: Section) => (e: LayoutChangeEvent) => void;
};

// ── Time range + price row: [ 06:00 – 07:00 | ৳ price ] 🗑 ─────────────────────
// The three fields share one bordered strip; the trash icon sits outside it.
const RANGE_TIME = 60;
const RANGE_DASH = 14;
const RANGE_TRASH = 36;

/** Column headings that line up with RangePriceRow's fields. */
export function RangeHeadings({ start, end, price }: { start: string; end: string; price: string }) {
  const { c } = useTheme();
  const head = (text: string, width?: number) => (
    <T size={12} weight="medium" color={c.dim} numberOfLines={1} style={width ? { width, textAlign: 'center' } : { flex: 1, paddingLeft: 13 }}>
      {text}
    </T>
  );
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: 1, paddingRight: RANGE_TRASH }}>
      {head(start, RANGE_TIME)}
      <View style={{ width: RANGE_DASH }} />
      {head(end, RANGE_TIME)}
      {head(price)}
    </View>
  );
}

export function RangePriceRow({
  start,
  end,
  price,
  onChange,
  timeError,
  priceError,
  pricePlaceholder,
  labels,
  onRemove,
}: {
  start: string;
  end: string;
  price: string;
  onChange: (p: { start?: string; end?: string; price?: string }) => void;
  timeError?: boolean;
  priceError?: boolean;
  pricePlaceholder?: string;
  labels: { start: string; end: string; price: string; remove: string };
  onRemove: () => void;
}) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <View
        style={{
          flex: 1,
          flexDirection: 'row',
          alignItems: 'center',
          height: 46,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: timeError || priceError ? c.danger : c.line,
          backgroundColor: c.card,
          overflow: 'hidden',
        }}
      >
        <TimeInput bare label={labels.start} value={start} onChange={(v) => onChange({ start: v })} style={{ width: RANGE_TIME, height: 44 }} />
        <T size={14} color={c.subtle} style={{ width: RANGE_DASH, textAlign: 'center' }}>
          –
        </T>
        <TimeInput bare label={labels.end} value={end} onChange={(v) => onChange({ end: v })} style={{ width: RANGE_TIME, height: 44 }} />
        <View style={{ width: 1, alignSelf: 'stretch', marginVertical: 10, backgroundColor: c.line }} />
        <T size={15} color={c.dim} style={{ paddingLeft: 12, paddingRight: 4 }}>
          ৳
        </T>
        <Input
          bare
          accessibilityLabel={labels.price}
          value={price}
          onChangeText={(v) => onChange({ price: v })}
          placeholder={pricePlaceholder ?? '1500'}
          keyboardType="decimal-pad"
          maxLength={7}
          style={{ flex: 1, minWidth: 0, height: 44, paddingRight: 10, fontVariant: ['tabular-nums'] }}
        />
      </View>
      <View style={{ width: RANGE_TRASH, alignItems: 'flex-end' }}>
        <RemoveButton label={labels.remove} onPress={onRemove} />
      </View>
    </View>
  );
}
