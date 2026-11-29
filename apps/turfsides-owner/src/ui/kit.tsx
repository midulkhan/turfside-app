import * as Haptics from 'expo-haptics';
import { router, useFocusEffect } from 'expo-router';
import { setStatusBarStyle } from 'expo-status-bar';
import { ChevronLeft } from 'lucide-react-native';
import { Children, useCallback, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  Text as RNText,
  StyleSheet,
  TextInput,
  View,
  type PressableProps,
  type StyleProp,
  type TextInputProps,
  type TextProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { font, useTheme } from './theme';

// ── Text ──────────────────────────────────────────────────────────────────
const TAKA_FONT: Record<string, string> = {
  [font.regular]: 'Taka-Medium',
  [font.medium]: 'Taka-Medium',
  [font.semibold]: 'Taka-Bold',
  [font.bold]: 'Taka-ExtraBold',
};

/** Geist has no "৳": swap a weight-matched taka-only font in wherever the sign appears. */
function withTaka(children: ReactNode, family: string): ReactNode {
  const swap = (s: string, key: number) =>
    !s.includes('৳')
      ? s
      : s.split('৳').flatMap((part, i) =>
          i === 0
            ? [part]
            : [
                <RNText key={`${key}-${i}`} style={{ fontFamily: TAKA_FONT[family] ?? 'Taka-Bold' }}>
                  ৳
                </RNText>,
                part,
              ],
        );
  if (typeof children === 'string') return swap(children, 0);
  if (Array.isArray(children)) return Children.map(children, (c, i) => (typeof c === 'string' ? swap(c, i) : c));
  return children;
}

type Weight = 'regular' | 'medium' | 'semibold' | 'bold';
export type TProps = TextProps & { size?: number; weight?: Weight; color?: string; align?: TextStyle['textAlign']; tabular?: boolean };

export function T({ size = 14, weight = 'regular', color, align, tabular, style, children, ...rest }: TProps) {
  const { c } = useTheme();
  const family = font[weight];
  return (
    <RNText
      maxFontSizeMultiplier={1.2}
      {...rest}
      style={[
        { fontFamily: family, fontSize: size, lineHeight: Math.round(size * 1.3), color: color ?? c.text, textAlign: align },
        tabular && { fontVariant: ['tabular-nums'] },
        style,
      ]}
    >
      {withTaka(children, family)}
    </RNText>
  );
}

// ── Buttons ───────────────────────────────────────────────────────────────
type BtnProps = Omit<PressableProps, 'style' | 'children'> & {
  label: string;
  /** An element, or a function given the button's text colour. */
  icon?: ReactNode | ((color: string) => ReactNode);
  kind?: 'primary' | 'lime' | 'outline' | 'danger' | 'ghost';
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
  small?: boolean;
};

export function Button({ label, icon, kind = 'primary', loading, disabled, style, small, onPress, ...rest }: BtnProps) {
  const { c, dark } = useTheme();
  const look = {
    primary: { bg: dark ? c.lime : c.hero, fg: dark ? c.onLime : '#ffffff', border: 'transparent' },
    lime: { bg: c.lime, fg: c.onLime, border: 'transparent' },
    outline: { bg: c.card, fg: c.text, border: c.line },
    danger: { bg: c.dangerSoft, fg: c.danger, border: 'transparent' },
    ghost: { bg: 'transparent', fg: c.text, border: 'transparent' },
  }[kind];
  const off = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!off, busy: !!loading }}
      disabled={off}
      onPress={(e) => {
        void Haptics.selectionAsync().catch(() => {});
        onPress?.(e);
      }}
      style={({ pressed }) => [
        {
          minHeight: small ? 40 : 48,
          paddingHorizontal: small ? 14 : 18,
          borderRadius: 14,
          backgroundColor: look.bg,
          borderWidth: 1,
          borderColor: look.border,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          opacity: off ? 0.5 : pressed ? 0.85 : 1,
        },
        style,
      ]}
      {...rest}
    >
      {loading ? <ActivityIndicator color={look.fg} /> : typeof icon === 'function' ? icon(look.fg) : icon}
      <T size={small ? 13 : 14} weight="semibold" color={look.fg}>
        {label}
      </T>
    </Pressable>
  );
}

// ── Surfaces ──────────────────────────────────────────────────────────────
export function Card({ children, style, tone }: { children: ReactNode; style?: StyleProp<ViewStyle>; tone?: 'lime' | 'orange' | 'info' | 'muted' }) {
  const { c } = useTheme();
  const tones = {
    lime: [c.limeSoft, c.limeLine],
    orange: [c.orangeSoft, c.orangeLine],
    info: [c.infoSoft, c.infoLine],
    muted: [c.muted, c.line],
  } as const;
  const [bg, line] = tone ? tones[tone] : [c.card, c.line];
  return <View style={[{ backgroundColor: bg, borderColor: line, borderWidth: 1, borderRadius: 16, padding: 14 }, style]}>{children}</View>;
}

export function Badge({ label, tone = 'neutral' }: { label: string; tone?: 'neutral' | 'lime' | 'success' | 'warning' | 'danger' | 'info' | 'orange' }) {
  const { c } = useTheme();
  const map = {
    neutral: [c.chip, c.dim],
    lime: [c.limeSoft, c.limeText],
    success: [c.successSoft, c.success],
    warning: [c.warningSoft, c.warning],
    danger: [c.dangerSoft, c.danger],
    info: [c.infoSoft, c.info],
    orange: [c.orangeSoft, c.orange],
  } as const;
  const [bg, fg] = map[tone];
  return (
    <View style={{ backgroundColor: bg, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, alignSelf: 'flex-start' }}>
      <T size={12} weight="semibold" color={fg}>
        {label}
      </T>
    </View>
  );
}

export function Avatar({ text, size = 36, tone = 'neutral' }: { text: string; size?: number; tone?: 'neutral' | 'lime' | 'orange' }) {
  const { c } = useTheme();
  const bg = tone === 'lime' ? c.lime : tone === 'orange' ? c.orangeSoft : c.chip;
  const fg = tone === 'lime' ? c.onLime : tone === 'orange' ? c.orange : c.text;
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2.8, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
      <T size={size * 0.36} weight="semibold" color={fg}>
        {text}
      </T>
    </View>
  );
}

/** Page background with safe-area padding at the top. */
export function Screen({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const { c } = useTheme();
  return <View style={[{ flex: 1, backgroundColor: c.bg }, style]}>{children}</View>;
}

/** Title bar for pushed screens: back arrow, title, optional right-hand action. */
export function Header({ title, subtitle, right, onBack }: { title: string; subtitle?: string; right?: ReactNode; onBack?: () => void }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ paddingTop: insets.top + 6, paddingHorizontal: 12, paddingBottom: 10, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Back"
        hitSlop={8}
        onPress={onBack ?? goBack}
        style={{ width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' }}
      >
        <ChevronLeft size={24} color={c.text} />
      </Pressable>
      <View style={{ flex: 1 }}>
        <T size={18} weight="semibold" numberOfLines={1}>
          {title}
        </T>
        {subtitle ? (
          <T size={12} color={c.dim} numberOfLines={1}>
            {subtitle}
          </T>
        ) : null}
      </View>
      {right}
    </View>
  );
}

/** Big page title for tab screens. */
export function TabTitle({ title, subtitle, right }: { title: string; subtitle?: string; right?: ReactNode }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ paddingTop: insets.top + 12, paddingHorizontal: 20, paddingBottom: 12, flexDirection: 'row', alignItems: 'flex-end', gap: 12 }}>
      <View style={{ flex: 1 }}>
        <T size={28} weight="semibold" style={{ letterSpacing: -0.5 }}>
          {title}
        </T>
        {subtitle ? (
          <T size={13} color={c.dim} style={{ marginTop: 2 }}>
            {subtitle}
          </T>
        ) : null}
      </View>
      {right}
    </View>
  );
}

export function SectionTitle({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 32 }}>
      <T size={16} weight="semibold">
        {title}
      </T>
      {action ? (
        <Pressable accessibilityRole="link" hitSlop={8} onPress={onAction} style={{ minHeight: 32, justifyContent: 'center' }}>
          <T size={13} weight="semibold" color={c.limeText}>
            {action}
          </T>
        </Pressable>
      ) : null}
    </View>
  );
}

/** Pill tabs ("Upcoming · Today · 7 days"). */
export function Segments<K extends string>({ items, value, onChange }: { items: { key: K; label: string }[]; value: K; onChange: (k: K) => void }) {
  const { c, dark } = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
      {items.map((it) => {
        const on = it.key === value;
        return (
          <Pressable
            key={it.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            onPress={() => onChange(it.key)}
            style={{
              minHeight: 36,
              paddingHorizontal: 14,
              borderRadius: 999,
              justifyContent: 'center',
              backgroundColor: on ? (dark ? c.lime : c.hero) : c.card,
              borderWidth: 1,
              borderColor: on ? 'transparent' : c.line,
            }}
          >
            <T size={13} weight="semibold" color={on ? (dark ? c.onLime : '#ffffff') : c.dim}>
              {it.label}
            </T>
          </Pressable>
        );
      })}
    </View>
  );
}

// ── Inputs ────────────────────────────────────────────────────────────────
export function Field({ label, hint, error, ...input }: TextInputProps & { label: string; hint?: string; error?: string | null }) {
  const { c } = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <T size={13} weight="medium" color={c.dim}>
        {label}
      </T>
      <TextInput
        placeholderTextColor={c.subtle}
        {...input}
        style={[
          {
            minHeight: 48,
            borderRadius: 14,
            borderWidth: 1,
            borderColor: error ? c.danger : c.line,
            backgroundColor: c.card,
            paddingHorizontal: 14,
            fontFamily: font.regular,
            fontSize: 15,
            color: c.text,
          },
          input.multiline && { minHeight: 80, paddingTop: 12, textAlignVertical: 'top' },
          input.style,
        ]}
      />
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

// ── States ────────────────────────────────────────────────────────────────
export function Loading({ label }: { label?: string }) {
  const { c } = useTheme();
  return (
    <View style={{ padding: 32, alignItems: 'center', gap: 10 }}>
      <ActivityIndicator color={c.dim} />
      {label ? (
        <T size={13} color={c.dim}>
          {label}
        </T>
      ) : null}
    </View>
  );
}

export function Empty({ title, body, action }: { title: string; body?: string; action?: ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={{ padding: 28, alignItems: 'center', gap: 6 }}>
      <T size={15} weight="semibold" align="center">
        {title}
      </T>
      {body ? (
        <T size={13} color={c.dim} align="center">
          {body}
        </T>
      ) : null}
      {action ? <View style={{ marginTop: 10 }}>{action}</View> : null}
    </View>
  );
}

export function ErrorNote({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { c } = useTheme();
  const msg = error instanceof Error ? error.message : 'Something went wrong.';
  return (
    <Card tone="orange" style={{ gap: 8 }}>
      <T size={13} color={c.orange}>
        {msg}
      </T>
      {onRetry ? <Button small kind="outline" label="Try again" onPress={onRetry} style={{ alignSelf: 'flex-start' }} /> : null}
    </Card>
  );
}

// ── Bottom sheet (modal) ──────────────────────────────────────────────────
export function Sheet({ visible, onClose, title, children }: { visible: boolean; onClose: () => void; title?: string; children: ReactNode }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Pressable accessibilityLabel="Close" onPress={onClose} style={[StyleSheet.absoluteFill, { backgroundColor: c.scrim }]} />
        <View
          style={{
            backgroundColor: c.bg,
            borderTopLeftRadius: 24,
            borderTopRightRadius: 24,
            paddingHorizontal: 20,
            paddingTop: 10,
            paddingBottom: insets.bottom + 16,
            maxHeight: '90%',
            gap: 14,
          }}
        >
          <View style={{ alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: c.line }} />
          {title ? (
            <T size={18} weight="semibold">
              {title}
            </T>
          ) : null}
          {children}
        </View>
      </View>
    </Modal>
  );
}

export function Row({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 10 }, style]}>{children}</View>;
}

/**
 * Light status bar text while this screen is in front (dark headers), the theme's own again when it
 * isn't. A plain <StatusBar> would stay light on the next screen pushed over it.
 */
export function useLightStatusBar() {
  const { dark } = useTheme();
  useFocusEffect(
    useCallback(() => {
      setStatusBarStyle('light', true);
      return () => setStatusBarStyle(dark ? 'light' : 'dark', true);
    }, [dark]),
  );
}

/** Back, or Home when there is nothing to go back to (a screen opened from a link). */
export const goBack = () => (router.canGoBack() ? router.back() : router.replace('/'));
