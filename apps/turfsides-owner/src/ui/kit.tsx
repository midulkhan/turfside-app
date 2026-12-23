import * as Haptics from 'expo-haptics';
import { Image as ExpoImage } from 'expo-image';
import { router, useFocusEffect } from 'expo-router';
import { setStatusBarStyle } from 'expo-status-bar';
import { ChevronLeft, ChevronRight, X } from 'lucide-react-native';
import { Children, useCallback, useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import {
  ActivityIndicator,
  Dimensions,
  Keyboard,
  KeyboardAvoidingView,
  LayoutAnimation,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text as RNText,
  StyleSheet,
  TextInput,
  View,
  useWindowDimensions,
  type PressableProps,
  type StyleProp,
  type TextInputInstance,
  type TextInputProps,
  type TextProps,
  type TextStyle,
  type ViewInstance,
  type ViewStyle,
} from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { Easing, SlideInDown, SlideInRight } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BellButton, SearchButton } from './header-buttons';
import { useOnline } from '@/lib/use-online';

import { useTopOfMenu } from './page';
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
      ]}>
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
      {...rest}>
      {loading ? <ActivityIndicator color={look.fg} /> : typeof icon === 'function' ? icon(look.fg) : icon}
      <T size={small ? 13 : 14} weight="semibold" color={look.fg}>
        {label}
      </T>
    </Pressable>
  );
}

// ── Surfaces ──────────────────────────────────────────────────────────────
export function Card({
  children,
  style,
  tone,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  tone?: 'lime' | 'orange' | 'info' | 'muted';
}) {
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

export function Badge({
  label,
  tone = 'neutral',
}: {
  label: string;
  tone?: 'neutral' | 'lime' | 'success' | 'warning' | 'danger' | 'info' | 'orange';
}) {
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

export function Avatar({
  text,
  uri,
  size = 36,
  tone = 'neutral',
}: {
  text: string;
  uri?: string | null;
  size?: number;
  tone?: 'neutral' | 'lime' | 'orange';
}) {
  const { c } = useTheme();
  const bg = tone === 'lime' ? c.lime : tone === 'orange' ? c.orangeSoft : c.chip;
  const fg = tone === 'lime' ? c.onLime : tone === 'orange' ? c.orange : c.text;
  // The photo when there is one (initials show while it loads and if it fails).
  if (uri)
    return (
      <View
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: bg,
          overflow: 'hidden',
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        <T size={size * 0.36} weight="semibold" color={fg}>
          {text}
        </T>
        <ExpoImage
          source={{ uri }}
          style={{ position: 'absolute', width: size, height: size }}
          contentFit="cover"
          transition={150}
          accessibilityIgnoresInvertColors
        />
      </View>
    );
  return (
    <View
      style={{ width: size, height: size, borderRadius: size / 2.8, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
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

/**
 * A form screen that keeps its fields and footer above the keyboard, also inside iOS page-sheet
 * modals (walk-in, close time), where the stock KeyboardAvoidingView misses the sheet's top gap
 * and the keyboard covers the footer.
 * The bottom safe-area gap of a footer slides under the keyboard, so the footer sits right on it.
 */
export function KeyboardScreen({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const ref = useRef<ViewInstance>(null);
  const [pad, setPad] = useState(0);
  const bottomGap = useSafeAreaInsets().bottom;
  useEffect(() => {
    const ios = Platform.OS === 'ios';
    const show = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', (e) => {
      // iOS: these screens always reach the bottom of the screen, but inside a page sheet
      // measureInWindow reports the sheet's own frame (y 0), so go by the screen instead.
      ref.current?.measureInWindow((_x, y, _w, h) => {
        const bottom = ios ? Dimensions.get('window').height : y + h;
        const cover = Math.max(0, Math.round(bottom - e.endCoordinates.screenY - bottomGap));
        if (ios && e.duration) LayoutAnimation.configureNext({ duration: e.duration, update: { type: 'keyboard' } });
        setPad(cover);
      });
    });
    const hide = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', (e) => {
      if (ios && e.duration) LayoutAnimation.configureNext({ duration: e.duration, update: { type: 'keyboard' } });
      setPad(0);
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, [bottomGap]);
  return (
    <View ref={ref} style={[{ flex: 1 }, style, { paddingBottom: pad }]}>
      {children}
    </View>
  );
}

/** Under every page title while the phone has no connection, so old numbers are never taken for new ones. */
export function OfflineNote({ inset = 16 }: { inset?: number }) {
  const { c } = useTheme();
  if (useOnline()) return null;
  return (
    <View
      accessibilityRole="alert"
      style={{ marginHorizontal: inset, marginBottom: 10, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12, borderWidth: 1, borderColor: c.orangeLine, backgroundColor: c.orangeSoft }}>
      <T size={13} weight="medium" color={c.orange}>
        No internet. What you see may be out of date.
      </T>
    </View>
  );
}

/** Title bar for pushed screens: back arrow, title, optional right-hand action. */
export function Header({ title, subtitle, right, onBack }: { title: string; subtitle?: string; right?: ReactNode; onBack?: () => void }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useTopOfMenu() && !onBack;
  return (
    <>
    <View
      style={{ paddingTop: insets.top + (top ? 14 : 8), paddingHorizontal: 16, paddingBottom: 12, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      {top ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          hitSlop={8}
          onPress={onBack ?? goBack}
          style={({ pressed }) => ({
            width: 40,
            height: 40,
            borderRadius: 20,
            borderWidth: 1,
            borderColor: c.line,
            backgroundColor: c.card,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: pressed ? 0.8 : 1,
          })}>
          <ChevronLeft size={22} color={c.text} />
        </Pressable>
      )}
      <View style={{ flex: 1, minHeight: 40, justifyContent: 'center' }}>
        <T size={top ? 24 : 18} weight="semibold" numberOfLines={1}>
          {title}
        </T>
        {subtitle ? (
          <T size={12} color={c.dim} numberOfLines={1}>
            {subtitle}
          </T>
        ) : null}
      </View>
      {right}
      {/* Beside the side menu every page has search and the bell, like the tabs. */}
      {top ? <SearchButton /> : null}
      {top ? <BellButton /> : null}
    </View>
    <OfflineNote />
    </>
  );
}

/** Big page title for tab screens. */
/** A tab's big title. `right`: a button beside it. `below`: a row under it (the turf picker), so a
 *  long turf name never squeezes the title. */
export function TabTitle({ title, subtitle, right, below }: { title: string; subtitle?: string; right?: ReactNode; below?: ReactNode }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ paddingTop: insets.top + 12, paddingHorizontal: 20, paddingBottom: 12, gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 12 }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <T size={28} weight="semibold" numberOfLines={1} style={{ letterSpacing: -0.5 }}>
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
      {below ? <View style={{ flexDirection: 'row' }}>{below}</View> : null}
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

/** Equal tabs in one bar, for switching what a whole page shows (Earnings periods, Reports). */
export function TabBar<K extends string>({ items, value, onChange }: { items: { key: K; label: string }[]; value: K; onChange: (k: K) => void }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: 4, backgroundColor: c.chip, borderRadius: 14, padding: 4 }}>
      {items.map((it) => {
        const on = it.key === value;
        return (
          <Pressable
            key={it.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            onPress={() => onChange(it.key)}
            style={{
              flex: 1,
              minHeight: 42,
              borderRadius: 10,
              backgroundColor: on ? c.card : 'transparent',
              alignItems: 'center',
              justifyContent: 'center',
            }}>
            <T size={13} weight={on ? 'semibold' : 'medium'} color={on ? c.text : c.dim}>
              {it.label}
            </T>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A card of menu rows, with an optional heading above it. */
export function MenuGroup({ title, children }: { title?: string; children: ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={{ gap: 8 }}>
      {title ? (
        <T size={13} weight="semibold" color={c.dim} accessibilityRole="header" style={{ paddingHorizontal: 4 }}>
          {title}
        </T>
      ) : null}
      <Card style={{ padding: 0, overflow: 'hidden' }}>{children}</Card>
    </View>
  );
}

/** One menu row: icon, name, a short note on the right, and an arrow. */
export function MenuRow({ icon, label, sub, onPress, last }: { icon: ReactNode; label: string; sub?: string; onPress: () => void; last?: boolean }) {
  const { c } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        minHeight: 56,
        paddingHorizontal: 14,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: c.line,
        backgroundColor: pressed ? c.muted : 'transparent',
      })}>
      <View style={{ width: 34, height: 34, borderRadius: 10, backgroundColor: c.chip, alignItems: 'center', justifyContent: 'center' }}>{icon}</View>
      <T weight="semibold" style={{ flex: 1 }}>
        {label}
      </T>
      {sub ? (
        <T size={13} color={c.dim} numberOfLines={1} style={{ maxWidth: '45%' }}>
          {sub}
        </T>
      ) : null}
      <ChevronRight size={18} color={c.dim} />
    </Pressable>
  );
}

/** Pill tabs ("Upcoming · Today · 7 days"). */
export function Segments<K extends string>({
  items,
  value,
  onChange,
}: {
  items: { key: K; label: string }[];
  value: K;
  onChange: (k: K) => void;
}) {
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
              minHeight: 40,
              paddingHorizontal: 14,
              borderRadius: 999,
              justifyContent: 'center',
              backgroundColor: on ? (dark ? c.lime : c.hero) : c.card,
              borderWidth: 1,
              borderColor: on ? 'transparent' : c.line,
            }}>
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
export function Field({
  label,
  hint,
  error,
  inputRef,
  ...input
}: TextInputProps & { label: string; hint?: string; error?: string | null; inputRef?: Ref<TextInputInstance> }) {
  const { c } = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <T size={13} weight="medium" color={c.dim}>
        {label}
      </T>
      <TextInput
        ref={inputRef}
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

/** Pop-ups open the way the screen is held (iOS keeps them upright otherwise, even on an iPad held sideways). */
export const ANY_WAY_UP: ('portrait' | 'portrait-upside-down' | 'landscape')[] = ['portrait', 'portrait-upside-down', 'landscape'];

// ── Bottom sheet (modal) ──────────────────────────────────────────────────
export function Sheet({
  visible,
  onClose,
  title,
  children,
  scrolls = true,
}: {
  visible: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  /** false: the content has its own scrolling list (with buttons pinned under it). */
  scrolls?: boolean;
}) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  // Swipe the sheet down to close it (like iOS and Android system sheets).
  const swipe = usePanGesture({
    runOnJS: true,
    activeOffsetY: 16,
    failOffsetX: [-20, 20],
    onDeactivate: (e) => {
      if (e.translationY > 70 || e.velocityY > 600) onClose();
    },
  });
  // Lift the sheet above the keyboard. The overlap is measured against the modal's own height,
  // so it is right on iOS and on Android whether or not the window resized (edge-to-edge).
  const screenH = useWindowDimensions().height;
  const rootH = useRef(0);
  const [kb, setKb] = useState(0);
  useEffect(() => {
    if (!visible) return;
    const ios = Platform.OS === 'ios';
    const show = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', (e) => {
      setKb(Math.max(0, (rootH.current || screenH) - e.endCoordinates.screenY));
    });
    const hide = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => setKb(0));
    return () => {
      show.remove();
      hide.remove();
      setKb(0);
    };
  }, [visible, screenH]);
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent supportedOrientations={ANY_WAY_UP}>
      {/* The sheet rides up with the keyboard so its fields and buttons stay in view. */}
      <View
        onLayout={(e) => (rootH.current = e.nativeEvent.layout.height)}
        style={{ flex: 1, justifyContent: 'flex-end', paddingBottom: kb }}>
        <Pressable accessibilityLabel="Close" onPress={onClose} style={[StyleSheet.absoluteFill, { backgroundColor: c.scrim }]} />
        <Animated.View
          // One smooth slide that stops dead (a spring overshoots and looks like a jump).
          entering={SlideInDown.duration(240).easing(Easing.out(Easing.cubic))}
          style={{
            width: '100%',
            maxWidth: 560, // a tablet: a panel in the middle, not a band across the screen
            alignSelf: 'center',
            backgroundColor: c.bg,
            borderTopLeftRadius: 28,
            borderTopRightRadius: 28,
            paddingHorizontal: 20,
            paddingTop: 10,
            paddingBottom: kb ? 16 : insets.bottom + 16,
            maxHeight: Math.min(screenH * 0.9, screenH - kb - insets.top - 8),
            gap: 14,
            shadowColor: '#000',
            shadowOpacity: 0.18,
            shadowRadius: 24,
            shadowOffset: { width: 0, height: -4 },
            elevation: 16,
          }}>
          {/* The handle and title close it with a swipe down; the content below scrolls. */}
          <GestureDetector gesture={swipe}>
            <View style={{ gap: 14 }}>
              <View style={{ alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: c.dash }} />
              {title ? (
                <T size={18} weight="semibold">
                  {title}
                </T>
              ) : null}
            </View>
          </GestureDetector>
          {/* Taller than the space left (small phone, keyboard up): it scrolls instead of being cut off. */}
          {scrolls ? (
            <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 14 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              {children}
            </ScrollView>
          ) : (
            children
          )}
        </Animated.View>
      </View>
    </Modal>
  );
}

export type SheetAction = { label: string; sub?: string; icon: ReactNode; tone?: 'lime' | 'danger' | 'neutral'; onPress: () => void };

/**
 * A professional action sheet (instead of the phone's plain alert): a header card for what you
 * tapped, then big rows with an icon tile, a label and one line of help, and Cancel. Looks the
 * same on iPhone and Android.
 */
export function ActionSheet({
  visible,
  onClose,
  title,
  sub,
  badge,
  actions,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  sub?: string;
  badge?: ReactNode;
  actions: SheetAction[];
}) {
  const { c, dark } = useTheme();
  const run = (a: SheetAction) => {
    void Haptics.selectionAsync().catch(() => {});
    onClose();
    // Let the sheet start closing before the next screen or dialog opens.
    setTimeout(a.onPress, 180);
  };
  return (
    <Sheet visible={visible} onClose={onClose}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 2 }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <T size={22} weight="bold" numberOfLines={1} style={{ letterSpacing: -0.4 }}>
            {title}
          </T>
          {sub ? (
            <T size={13} color={c.dim} numberOfLines={1} style={{ marginTop: 2 }}>
              {sub}
            </T>
          ) : null}
        </View>
        {badge}
      </View>
      <View style={{ backgroundColor: c.card, borderRadius: 20, borderWidth: 1, borderColor: c.line, overflow: 'hidden' }}>
        {actions.map((a, i) => {
          const tile =
            a.tone === 'lime'
              ? { bg: c.lime, fg: c.onLime }
              : a.tone === 'danger'
                ? { bg: c.dangerSoft, fg: c.danger }
                : { bg: c.chip, fg: c.text };
          return (
            <Pressable
              key={a.label}
              accessibilityRole="button"
              accessibilityLabel={a.sub ? `${a.label}. ${a.sub}` : a.label}
              onPress={() => run(a)}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 14,
                paddingHorizontal: 14,
                paddingVertical: 14,
                minHeight: 68,
                borderTopWidth: i ? 1 : 0,
                borderTopColor: c.line,
                backgroundColor: pressed ? c.muted : 'transparent',
              })}>
              <View
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 14,
                  backgroundColor: tile.bg,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}>
                {a.icon}
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <T size={16} weight="semibold" color={a.tone === 'danger' ? c.danger : c.text}>
                  {a.label}
                </T>
                {a.sub ? (
                  <T size={12.5} color={c.dim} numberOfLines={2}>
                    {a.sub}
                  </T>
                ) : null}
              </View>
              <ChevronRight size={18} color={c.subtle} />
            </Pressable>
          );
        })}
      </View>
      <Pressable
        accessibilityRole="button"
        onPress={onClose}
        style={({ pressed }) => ({
          height: 52,
          borderRadius: 26,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: pressed ? c.muted : dark ? c.card : c.chip,
        })}>
        <T size={16} weight="semibold">
          Cancel
        </T>
      </Pressable>
    </Sheet>
  );
}

/**
 * A panel that slides in from the right and covers 80% of the screen (filters and the like).
 * Closes on a tap on the dimmed side, the ✕, Android back, or a swipe to the right.
 */
export function SideSheet({
  visible,
  onClose,
  title,
  children,
  footer,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const swipe = usePanGesture({
    runOnJS: true,
    activeOffsetX: 20,
    failOffsetY: [-20, 20],
    onDeactivate: (e) => {
      if (e.translationX > 60 || e.velocityX > 500) onClose();
    },
  });
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent supportedOrientations={ANY_WAY_UP}>
      <Pressable accessibilityLabel="Close" onPress={onClose} style={[StyleSheet.absoluteFill, { backgroundColor: c.scrim }]} />
      <GestureDetector gesture={swipe}>
        <Animated.View
          entering={SlideInRight.duration(260)}
          style={{
            position: 'absolute',
            top: 0,
            right: 0,
            bottom: 0,
            width: '80%',
            maxWidth: 420,
            backgroundColor: c.bg,
            borderTopLeftRadius: 24,
            borderBottomLeftRadius: 24,
            shadowColor: '#000',
            shadowOpacity: 0.18,
            shadowRadius: 24,
            shadowOffset: { width: -4, height: 0 },
            elevation: 16,
          }}>
          {/* Keyboard padding goes on this view; the safe-area gap sits on the footer so the two don't fight. */}
          <KeyboardAvoidingView behavior="padding" style={{ flex: 1, paddingTop: insets.top + 12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: 20, paddingRight: 10, paddingBottom: 8 }}>
              <T size={20} weight="semibold" style={{ flex: 1 }}>
                {title}
              </T>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close"
                hitSlop={8}
                onPress={onClose}
                style={({ pressed }) => ({
                  width: 40,
                  height: 40,
                  borderRadius: 20,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: pressed ? c.muted : 'transparent',
                })}>
                <X size={22} color={c.text} />
              </Pressable>
            </View>
            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16, gap: 20 }}
              keyboardShouldPersistTaps="handled">
              {children}
            </ScrollView>
            {footer ? (
              <View
                style={{
                  paddingHorizontal: 20,
                  paddingTop: 12,
                  paddingBottom: Math.max(insets.bottom, 12) + 8,
                  gap: 8,
                  borderTopWidth: 1,
                  borderTopColor: c.line,
                }}>
                {footer}
              </View>
            ) : (
              <View style={{ height: insets.bottom }} />
            )}
          </KeyboardAvoidingView>
        </Animated.View>
      </GestureDetector>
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
