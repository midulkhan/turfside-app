import { Check, ChevronDown, MessageCircle, Minus, Phone, Plus, type LucideIcon } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { Keyboard, Linking, Pressable, View, type StyleProp, type ViewStyle } from 'react-native';

import { formatPhone, fullPhone, telLink } from '@/components/match/contact-row';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input, PhoneInput } from '@/components/ui/input';
import { OptionSheet, type Option } from '@/components/ui/option-sheet';
import { PressableScale } from '@/components/ui/pressable-scale';
import { Text } from '@/components/ui/text';
import type { MatchLevel, MatchPosition } from '@/features/api/types';
import { useSession } from '@/features/session/session';
import { haptic } from '@/lib/haptics';
import { isBdMobile } from '@/lib/validation';
import { dayOfMonth, formatDay, weekday, type DayKey } from '@/lib/time';
import { createStyles } from '@/theme/styles';
import { colors, palettes, radius, size, space } from '@/theme/tokens';

/**
 * Shared pieces of the Games screens (same look as turfsides.com/games): white blocks for facts, one
 * dark panel for the action, a lime card once you're in.
 */

export const LEVELS: { value: MatchLevel; label: string }[] = [
  { value: 'casual', label: 'Casual' },
  { value: 'regular', label: 'Regular' },
  { value: 'competitive', label: 'Competitive' },
];
export const POSITIONS: { value: MatchPosition; label: string }[] = [
  { value: 'any', label: 'Any position' },
  { value: 'goalkeeper', label: 'Goalkeeper' },
  { value: 'defender', label: 'Defender' },
  { value: 'midfielder', label: 'Midfielder' },
  { value: 'forward', label: 'Forward' },
];
export const positionText = (p: MatchPosition) => POSITIONS.find((x) => x.value === p)?.label ?? 'Any position';

// ── Surfaces ───────────────────────────────────────────────────────────────

/** White card with a heading. */
export function Block({ title, sub, right, children, style }: { title?: string; sub?: string; right?: ReactNode; children?: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <Card style={[styles.block, style]}>
      {title ? (
        <View style={styles.blockHead}>
          <View style={styles.flex}>
            <Text variant="h3" accessibilityRole="header">
              {title}
            </Text>
            {sub ? (
              <Text variant="label" color={colors.textMuted}>
                {sub}
              </Text>
            ) : null}
          </View>
          {right}
        </View>
      ) : null}
      {children}
    </Card>
  );
}

/** The dark action panel. */
export function Panel({ title, sub, icon: Icon, children }: { title: string; sub?: string; icon?: LucideIcon; children?: ReactNode }) {
  return (
    <View style={styles.panel}>
      {Icon ? (
        <View style={styles.panelIcon}>
          <Icon size={26} color={colors.charcoal} strokeWidth={2.4} />
        </View>
      ) : null}
      <View style={styles.panelHead}>
        <Text variant="h2" color={colors.textOnDark} accessibilityRole="header">
          {title}
        </Text>
        {sub ? (
          <Text variant="label" color={colors.textOnDarkMuted} style={styles.panelSub}>
            {sub}
          </Text>
        ) : null}
      </View>
      {children}
    </View>
  );
}

export function HowItWorks({ title = 'How it works', steps }: { title?: string; steps: { title: string; body: string }[] }) {
  return (
    <Block title={title}>
      <View style={styles.steps}>
        {steps.map((s, i) => (
          <View key={s.title} style={styles.step}>
            <View style={styles.stepNo}>
              <Text variant="labelStrong" color={colors.charcoal}>
                {i + 1}
              </Text>
            </View>
            <View style={styles.flex}>
              <Text variant="bodyStrong">{s.title}</Text>
              <Text variant="label" color={colors.textMuted}>
                {s.body}
              </Text>
            </View>
          </View>
        ))}
      </View>
    </Block>
  );
}

/** "Tue / 30 / Dec". */
export function DateTile({ day }: { day: DayKey }) {
  return (
    <View style={styles.date} accessible accessibilityLabel={formatDay(day)}>
      <Text variant="caption" color={colors.textMuted}>
        {weekday(day)}
      </Text>
      <Text variant="h3">{dayOfMonth(day)}</Text>
      <Text variant="caption" color={colors.textMuted}>
        {formatDay(day, { year: false }).split(' ')[2]}
      </Text>
    </View>
  );
}

/** A coloured dot and a few words. */
export function DotTag({ color, text }: { color: string; text: string }) {
  return (
    <View style={styles.dotTag}>
      <View style={[styles.dot, { backgroundColor: color }]} />
      <Text variant="labelStrong" style={styles.shrink}>
        {text}
      </Text>
    </View>
  );
}

// ── Controls on the dark panel ─────────────────────────────────────────────

export function FieldLabel({ children }: { children: string }) {
  return (
    <Text variant="labelStrong" color={colors.textOnDark} style={styles.fieldLabel}>
      {children}
    </Text>
  );
}

/** One choice out of a few, as pills. `lime`: the picked one is lime (the main choice of a form). */
export function PillChoice<T extends string | number>({
  label,
  options,
  value,
  onChange,
  lime,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  lime?: boolean;
}) {
  return (
    <View style={styles.pills} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <PressableScale
            key={o.value}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            onPress={() => {
              haptic.select();
              onChange(o.value);
            }}
            style={[styles.pill, on && { backgroundColor: lime ? colors.lime : colors.textOnDark }]}>
            <Text variant="labelStrong" color={on ? colors.charcoal : colors.textOnDark}>
              {o.label}
            </Text>
          </PressableScale>
        );
      })}
    </View>
  );
}

function StepButton({ icon: Icon, label, to, off, light, onPress }: { icon: LucideIcon; label: string; to: number; off: boolean; light?: boolean; onPress: (n: number) => void }) {
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: off }}
      disabled={off}
      hitSlop={4}
      onPress={() => {
        haptic.select();
        onPress(to);
      }}
      style={[styles.stepBtn, { backgroundColor: light ? colors.surfaceMuted : colors.inkMuted }, off && styles.off]}>
      <Icon size={20} color={light ? colors.text : colors.textOnDark} strokeWidth={2.4} />
    </PressableScale>
  );
}

export function StepperRow({
  title,
  sub,
  value,
  min = 1,
  max,
  onChange,
  light,
}: {
  title: string;
  sub: string;
  value: number;
  min?: number;
  max: number;
  onChange: (n: number) => void;
  /** On a white card instead of the dark panel. */
  light?: boolean;
}) {
  const fg = light ? colors.text : colors.textOnDark;
  const step = { light, onPress: onChange };
  return (
    <View style={styles.stepRow}>
      <View style={styles.flex}>
        <Text variant="bodyStrong" color={fg}>
          {title}
        </Text>
        <Text variant="label" color={light ? colors.textMuted : colors.textOnDarkMuted}>
          {sub}
        </Text>
      </View>
      <StepButton {...step} icon={Minus} label={`${title}: one less`} to={value - 1} off={value <= min} />
      <Text variant="number" color={fg} style={styles.stepValue} accessibilityLiveRegion="polite">
        {value}
      </Text>
      <StepButton {...step} icon={Plus} label={`${title}: one more`} to={value + 1} off={value >= max} />
    </View>
  );
}

/** A dropdown: shows the pick, opens the app's option sheet. */
export function SelectField<T extends string>({
  label,
  title,
  options,
  value,
  onChange,
  dark,
  style,
}: {
  label: string;
  /** The sheet's heading (default: the label). */
  title?: string;
  options: Option<T>[];
  value: T;
  onChange: (v: T) => void;
  dark?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const [open, setOpen] = useState(false);
  const fg = dark ? colors.textOnDark : colors.text;
  const shown = options.find((o) => o.value === value)?.label ?? '';
  return (
    <View style={[styles.select, style]}>
      <Text variant="labelStrong" color={fg}>
        {label}
      </Text>
      <PressableScale
        scaleTo={0.985}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${shown}. Change`}
        onPress={() => {
          Keyboard.dismiss();
          setOpen(true);
        }}
        style={[styles.selectBox, dark && styles.selectDark]}>
        <Text variant="bodyStrong" color={fg} style={styles.flex}>
          {shown}
        </Text>
        <ChevronDown size={size.iconSm} color={dark ? colors.textOnDarkMuted : colors.textMuted} strokeWidth={2.2} />
      </PressableScale>
      <OptionSheet visible={open} title={title ?? label} options={options} value={value} onSelect={onChange} onClose={() => setOpen(false)} />
    </View>
  );
}

export function TeamNameField({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (v: string) => void; placeholder: string }) {
  return <Input tone="dark" label={label} value={value} onChangeText={onChange} placeholder={placeholder} maxLength={40} autoCapitalize="words" returnKeyType="done" />;
}

/** "You pay ৳230 · Cash or bKash, to Rafi at the turf". */
export function CostRow({ title, sub, value }: { title: string; sub: string; value: string }) {
  return (
    <View style={styles.cost}>
      <View style={styles.flex}>
        <Text variant="bodyStrong" color={colors.textOnDark}>
          {title}
        </Text>
        <Text variant="label" color={colors.textOnDarkMuted}>
          {sub}
        </Text>
      </View>
      <Text variant="number" color={colors.lime}>
        {value}
      </Text>
    </View>
  );
}

export function Summary({ rows }: { rows: [string, string][] }) {
  return (
    <View style={styles.summary}>
      {rows.map(([k, v]) => (
        <View key={k} style={styles.sumRow}>
          <Text variant="label" color={colors.textOnDarkMuted} style={styles.sumKey}>
            {k}
          </Text>
          <Text variant="labelStrong" color={colors.textOnDark} align="right" style={styles.flex}>
            {v}
          </Text>
        </View>
      ))}
    </View>
  );
}

export function FormError({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <Text variant="labelStrong" color={palettes.dark.danger} accessibilityRole="alert" accessibilityLiveRegion="assertive">
      {text}
    </Text>
  );
}

// ── Phone numbers ──────────────────────────────────────────────────────────

/** "1762345908" → "01762 ••••08". */
const maskPhone = (p: string) => {
  const f = formatPhone(p);
  return /^0\d{4} \d{6}$/.test(f) ? `${f.slice(0, 6)}••••${f.slice(-2)}` : f;
};

/** Agreement to share your number for this game, and which number (yours, or another just for this game). */
export function usePhoneShare() {
  const [agreed, setAgreed] = useState(false);
  const [other, setOther] = useState(false);
  const [phone, setPhone] = useState('');
  const valid = isBdMobile(phone);
  return {
    agreed,
    setAgreed,
    other,
    setOther,
    phone,
    setPhone,
    valid,
    ok: !other || valid,
    /** 10 digits when a different number is used; otherwise the account's. */
    value: other && valid ? phone : undefined,
    reset: () => {
      setAgreed(false);
      setOther(false);
      setPhone('');
    },
  };
}
export type PhoneShare = ReturnType<typeof usePhoneShare>;

/** The API refuses to post, join or challenge without this agreement. `text`: what is shared with whom. */
export function PhoneConsent({ phone, text, onChange, light }: { phone: PhoneShare; text: (number: string) => string; onChange?: () => void; /** On a white sheet instead of the dark panel. */ light?: boolean }) {
  const { user } = useSession();
  const number = phone.other ? 'this number' : user?.phone ? maskPhone(user.phone) : 'my number';
  return (
    <View style={styles.consentWrap}>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: phone.agreed }}
        onPress={() => {
          haptic.select();
          phone.setAgreed(!phone.agreed);
          onChange?.();
        }}
        style={[styles.consent, phone.agreed && styles.consentOn]}>
        <View style={[styles.box, phone.agreed && styles.boxOn]}>{phone.agreed ? <Check size={16} color={colors.charcoal} strokeWidth={3} /> : null}</View>
        <Text variant="labelStrong" color={colors.textOnDark} style={styles.flex}>
          {text(number)}
        </Text>
      </Pressable>
      {phone.agreed ? (
        <>
          {phone.other ? (
            <PhoneInput
              tone={light ? 'light' : 'dark'}
              value={phone.phone}
              onChangeText={(v) => {
                phone.setPhone(v);
                onChange?.();
                if (isBdMobile(v)) Keyboard.dismiss(); // done: the button is right below
              }}
              accessibilityLabel="Number for this game"
              error={phone.phone.length === 10 && !phone.valid ? 'Enter a valid Bangladesh mobile number.' : undefined}
              hint="Only for this game. Your account number stays private."
            />
          ) : null}
          <LinkButton dark={!light} label={phone.other ? 'Use my account number' : 'Use a different number for this game'} onPress={() => phone.setOther(!phone.other)} />
        </>
      ) : null}
    </View>
  );
}

/** Call and WhatsApp, for the two people a game puts in touch. */
export function ContactButtons({ name, phone, on = 'dark' }: { name: string; phone: string; on?: 'dark' | 'lime' | 'light' }) {
  return (
    <View style={styles.contact}>
      <Button
        // The name is right above.
        label="Call"
        icon={Phone}
        small
        variant={on === 'dark' ? 'primary' : on === 'lime' ? 'dark' : 'outline'}
        style={styles.grow}
        onPress={() => void Linking.openURL(telLink(phone))}
        accessibilityHint={`${name}, ${formatPhone(phone)}`}
      />
      <Button
        label="WhatsApp"
        icon={MessageCircle}
        small
        variant="light"
        style={styles.grow}
        onPress={() => void Linking.openURL(`https://wa.me/${fullPhone(phone).replace(/^\+/, '')}`)}
      />
    </View>
  );
}

// ── Second thoughts ────────────────────────────────────────────────────────

export function LinkButton({ label, onPress, dark, center }: { label: string; onPress: () => void; dark?: boolean; center?: boolean }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} hitSlop={8} style={({ pressed }) => [styles.link, center && styles.linkCenter, pressed && styles.off]}>
      <Text variant="labelStrong" color={dark ? colors.textOnDark : colors.text} align={center ? 'center' : undefined}>
        {label}
      </Text>
    </Pressable>
  );
}

/** A quiet way out that asks once, in place ("I can't make it" → "Keep my spot / Yes, leave"). */
export function ConfirmLink({
  label,
  question,
  body,
  keep,
  yes,
  busy,
  onYes,
  on = 'dark',
}: {
  label: string;
  question: string;
  body?: string;
  keep: string;
  yes: string;
  busy: boolean;
  onYes: () => void;
  on?: 'dark' | 'lime';
}) {
  const [sure, setSure] = useState(false);
  const fg = on === 'dark' ? colors.textOnDark : colors.charcoal;
  if (!sure)
    return (
      <Pressable accessibilityRole="button" onPress={() => setSure(true)} hitSlop={8} style={({ pressed }) => [styles.link, styles.linkCenter, pressed && styles.off]}>
        <Text variant="labelStrong" color={fg} align="center">
          {label}
        </Text>
      </Pressable>
    );
  return (
    <View style={styles.confirm}>
      <Text variant="bodyStrong" color={fg}>
        {question}
      </Text>
      {body ? (
        <Text variant="label" color={on === 'dark' ? colors.textOnDarkMuted : colors.charcoal}>
          {body}
        </Text>
      ) : null}
      <View style={styles.contact}>
        <Button label={keep} small variant={on === 'dark' ? 'light' : 'dark'} style={styles.grow} disabled={busy} onPress={() => setSure(false)} />
        <PressableScale
          accessibilityRole="button"
          accessibilityState={{ busy, disabled: busy }}
          disabled={busy}
          onPress={onYes}
          style={[styles.yes, { borderColor: on === 'dark' ? colors.textOnDarkMuted : colors.charcoal }, busy && styles.off]}>
          <Text variant="labelStrong" color={fg} align="center">
            {yes}
          </Text>
        </PressableScale>
      </View>
    </View>
  );
}

const styles = createStyles(() => ({
  flex: { flex: 1, minWidth: 0 },
  shrink: { flexShrink: 1 },
  off: { opacity: 0.45 },
  block: { gap: space[4] },
  blockHead: { flexDirection: 'row', alignItems: 'flex-start', gap: space[3] },
  panel: { backgroundColor: colors.inverse, borderRadius: radius.xl, padding: space[5], gap: space[4], borderWidth: 1, borderColor: colors.borderOnDark },
  panelIcon: { width: 56, height: 56, borderRadius: 28, backgroundColor: colors.lime, alignItems: 'center', justifyContent: 'center' },
  panelHead: { gap: space[1] },
  panelSub: { lineHeight: 20 },
  steps: { gap: space[4] },
  step: { flexDirection: 'row', gap: space[3], alignItems: 'flex-start' },
  stepNo: { width: 30, height: 30, borderRadius: 15, backgroundColor: colors.lime, alignItems: 'center', justifyContent: 'center' },
  date: { width: 58, minHeight: 72, paddingVertical: space[1], borderRadius: radius.md, backgroundColor: colors.surfaceMuted, alignItems: 'center', justifyContent: 'center' },
  dotTag: { flexDirection: 'row', alignItems: 'center', gap: space[2] },
  dot: { width: 9, height: 9, borderRadius: 5 },
  fieldLabel: { marginBottom: -space[2] },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  pill: {
    minHeight: size.controlSm,
    paddingHorizontal: space[4],
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.inkMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepRow: { flexDirection: 'row', alignItems: 'center', gap: space[2] },
  stepBtn: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  stepValue: { minWidth: 34, textAlign: 'center', fontVariant: ['tabular-nums'] },
  select: { gap: space[2] },
  selectBox: {
    minHeight: size.control,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: space[4],
    paddingVertical: space[2],
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[2],
  },
  selectDark: { backgroundColor: colors.inkRaised, borderColor: colors.borderOnDark },
  cost: { flexDirection: 'row', alignItems: 'center', gap: space[3], paddingTop: space[4], borderTopWidth: 1, borderTopColor: colors.borderOnDark },
  summary: { gap: space[3], paddingTop: space[4], borderTopWidth: 1, borderTopColor: colors.borderOnDark },
  sumRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space[4] },
  sumKey: { minWidth: 70 },
  consentWrap: { gap: space[3] },
  consent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    minHeight: 60,
    padding: space[4],
    borderRadius: radius.md,
    backgroundColor: colors.inkMuted,
    borderWidth: 1.5,
    borderColor: colors.inkMuted,
  },
  consentOn: { borderColor: colors.lime },
  box: { width: 26, height: 26, borderRadius: 8, borderWidth: 2, borderColor: colors.textOnDarkMuted, alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: colors.lime, borderColor: colors.lime },
  contact: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  grow: { flexGrow: 1, flexBasis: '46%' },
  link: { minHeight: 32, justifyContent: 'center', alignSelf: 'flex-start' },
  linkCenter: { alignSelf: 'center', minHeight: 40 },
  confirm: { gap: space[2] },
  yes: { flexGrow: 1, flexBasis: '46%', minHeight: size.controlSm, borderRadius: radius.pill, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space[3], paddingVertical: 6 },
}));
