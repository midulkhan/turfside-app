import * as Linking from 'expo-linking';
import { Check, Eye, EyeOff, Globe, ChevronDown } from 'lucide-react-native';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import {
  ActivityIndicator,
  BackHandler,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  type TextInputInstance,
  type TextInputProps,
} from 'react-native';
import Animated, { FadeIn, FadeInLeft, FadeInRight, useAnimatedStyle, useSharedValue, withSequence, withTiming, ZoomIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Path, Rect, SvgXml } from 'react-native-svg';

import { T } from './kit';
import { TS_MARK_SVG } from './logo-svg';
import { font, useTheme } from './theme';

/**
 * Sign-in and sign-up building blocks, copied from the owner website (manage.turfsides.com
 * /login and /signup): same layout, wording, sizes and colours, in light and dark.
 */

// The website's own colour tokens (read from its CSS, Nov 2026).
const LIGHT = {
  background: '#f5f6f2',
  foreground: '#161b1d',
  card: '#ffffff',
  muted: '#eef0ea',
  mutedFg: '#5c6468',
  border: '#e2e5dc',
  input: '#dfe2d9',
  ring: '#a8c43a',
  info: '#3b6fd8',
  infoSoft: '#e8effc',
  destructive: '#d92d20',
  success: '#2f8a3e',
  warning: '#b54708',
  primaryBg: '#0d1112',
  primaryFg: '#ffffff',
};
const DARK: typeof LIGHT = {
  background: '#0a0d0e',
  foreground: '#eef1ea',
  card: '#121718',
  muted: '#1b2224',
  mutedFg: '#a3abae',
  border: '#232b2e',
  input: '#2a3336',
  ring: '#c8e64f',
  info: '#7ea6ff',
  infoSoft: '#172338',
  destructive: '#ff6b5e',
  success: '#6fd27f',
  warning: '#f5a35c',
  primaryBg: '#ffffff',
  primaryFg: '#0d1112',
};
export const LIME = '#ddf85c';
/** '#a8c43a' + 0.4 → 'rgba(168,196,58,0.4)'. */
const hexA = (hex: string, a: number) => `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},${a})`;
export function useAuthColors() {
  return useTheme().dark ? DARK : LIGHT;
}

/** The TS mark in one colour (the website draws it as a lime mask on a dark tile). */
export function TsMark({ width, height, color }: { width: number; height: number; color: string }) {
  return <SvgXml xml={TS_MARK_SVG.replace(/fill="#[0-9A-Fa-f]{6}"/g, `fill="${color}"`)} width={width} height={height} />;
}

// ── Page frame: logo + "Create account" / "Sign in", centred column, footer ──────────
/**
 * Going back a step inside a multi-step form (the steps share one screen, so the system's own back
 * has nowhere to go): Android's back button / back gesture, and a swipe in from the left edge.
 */
function useStepBack(onBack: (() => void) | null | undefined) {
  useEffect(() => {
    if (!onBack) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);
  return usePanGesture({
    runOnJS: true,
    enabled: !!onBack,
    hitSlop: { left: 0, width: 32 },
    activeOffsetX: 20,
    failOffsetY: [-20, 20],
    onDeactivate: (e) => {
      if (e.translationX > 60 || e.velocityX > 500) onBack?.();
    },
  });
}

export function AuthShell({
  children,
  aside,
  onBack,
}: {
  children: ReactNode;
  aside: { cta: string; onPress: () => void };
  /** Where back goes from the current step; null on the first step. */
  onBack?: (() => void) | null;
}) {
  const k = useAuthColors();
  const insets = useSafeAreaInsets();
  const [lang, setLang] = useState(false);
  const back = useStepBack(onBack);
  return (
    <GestureDetector gesture={back}>
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: k.background }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          contentContainerStyle={{ flexGrow: 1, paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24, paddingHorizontal: 24 }}
          keyboardShouldPersistTaps="handled"
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 8,
                  backgroundColor: '#161b1d',
                  alignItems: 'center',
                  justifyContent: 'center',
                  shadowColor: '#000',
                  shadowOpacity: 0.1,
                  shadowRadius: 2,
                  shadowOffset: { width: 0, height: 1 },
                  elevation: 1,
                }}
              >
                <TsMark width={28} height={18} color={LIME} />
              </View>
              <View>
                <T size={15} weight="semibold" color={k.foreground} style={{ letterSpacing: -0.375, lineHeight: 19 }}>
                  TurfSides
                </T>
                <T size={11} weight="medium" color={k.mutedFg} style={{ letterSpacing: 1.76, lineHeight: 14 }}>
                  OWNER
                </T>
              </View>
            </View>
            <Pressable
              accessibilityRole="link"
              onPress={aside.onPress}
              style={({ pressed }) => ({
                height: 32,
                paddingHorizontal: 12,
                borderRadius: 6,
                borderWidth: 1,
                borderColor: k.border,
                backgroundColor: k.card,
                justifyContent: 'center',
                opacity: pressed ? 0.8 : 1,
              })}
            >
              <T size={14} weight="medium" color={k.mutedFg}>
                {aside.cta}
              </T>
            </Pressable>
          </View>

          <View style={{ flex: 1, justifyContent: 'center', paddingVertical: 48 }}>
            <View style={{ width: '100%', maxWidth: 400, alignSelf: 'center' }}>{children}</View>
          </View>

          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <T size={12} color={k.mutedFg}>
              © TurfSides
            </T>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Language: English"
              onPress={() => setLang(true)}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 }}
            >
              <Globe size={14} color={k.mutedFg} />
              <T size={12} color={k.mutedFg}>
                ENG
              </T>
              <ChevronDown size={13} color={k.mutedFg} />
            </Pressable>
          </View>
        </ScrollView>

        <Modal visible={lang} transparent animationType="fade" onRequestClose={() => setLang(false)}>
          <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.25)' }]} onPress={() => setLang(false)} />
          <View
            style={{
              position: 'absolute',
              right: 24,
              bottom: insets.bottom + 56,
              minWidth: 170,
              backgroundColor: k.card,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: k.border,
              padding: 4,
              shadowColor: '#000',
              shadowOpacity: 0.15,
              shadowRadius: 12,
              shadowOffset: { width: 0, height: 6 },
              elevation: 6,
            }}
          >
            <Pressable onPress={() => setLang(false)} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 8, borderRadius: 6 }}>
              <Check size={14} color={k.foreground} />
              <T size={14} color={k.foreground}>
                English
              </T>
            </Pressable>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 8, paddingLeft: 30, opacity: 0.5 }}>
              <T size={14} color={k.foreground}>
                বাংলা · soon
              </T>
            </View>
          </View>
        </Modal>
      </KeyboardAvoidingView>
    </GestureDetector>
  );
}

/** One step of a flow: slides in from the side it came from and fades in. */
export function AuthStep({ id, dir, children }: { id: string; dir: number; children: ReactNode }) {
  return (
    <Animated.View key={id} entering={(dir > 0 ? FadeInRight : FadeInLeft).duration(300)}>
      {children}
    </Animated.View>
  );
}

/** Icon in a double tile (64pt outer, rounded 16, inner card tile). `success` = lime. */
export function IconTile({ children, success }: { children: ReactNode; success?: boolean }) {
  const k = useAuthColors();
  return (
    <View
      style={{
        alignSelf: 'center',
        marginBottom: 24,
        width: 64,
        height: 64,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: k.border,
        backgroundColor: k.muted,
        padding: 6,
      }}
    >
      <Animated.View
        entering={ZoomIn.duration(300)}
        style={{
          flex: 1,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: success ? 'transparent' : k.border,
          backgroundColor: success ? LIME : k.card,
          alignItems: 'center',
          justifyContent: 'center',
          shadowColor: '#000',
          shadowOpacity: 0.08,
          shadowRadius: 2,
          shadowOffset: { width: 0, height: 1 },
        }}
      >
        {children}
      </Animated.View>
    </View>
  );
}
/** The website's own pitch icon (sign-up's "List your turf"). */
export function PitchIcon({ size = 22, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Rect x={2} y={4.5} width={20} height={15} rx={1} />
      <Path d="M12 4.5v15" />
      <Circle cx={12} cy={12} r={3} />
      <Path d="M2 8.5h3.5v7H2M22 8.5h-3.5v7H22" />
    </Svg>
  );
}

/** Colour for icons inside an IconTile. */
export const useIconColor = () => useAuthColors().foreground;

export function AuthTitle({ title, sub }: { title: string; sub?: ReactNode }) {
  const k = useAuthColors();
  return (
    <View style={{ marginBottom: 32 }}>
      <T size={30} weight="semibold" color={k.foreground} align="center" style={{ letterSpacing: -0.75, lineHeight: 38 }}>
        {title}
      </T>
      {sub ? (
        <T size={14} color={k.mutedFg} align="center" style={{ marginTop: 8, lineHeight: 20 }}>
          {sub}
        </T>
      ) : null}
    </View>
  );
}
/** Bold part inside a subtitle ("…sent to name@x.com"). */
export function Strong({ children }: { children: ReactNode }) {
  const k = useAuthColors();
  return (
    <T size={14} weight="bold" color={k.foreground}>
      {children}
    </T>
  );
}

// ── Fields ────────────────────────────────────────────────────────────────
export function AuthInput({ trailing, invalid, readOnly, style, ...props }: TextInputProps & { trailing?: ReactNode; invalid?: boolean; readOnly?: boolean }) {
  const k = useAuthColors();
  const [focus, setFocus] = useState(false);
  // The website's focus ring: 3px of the ring colour at 40% around the field (destructive at 15% when invalid).
  const ring = invalid ? hexA(k.destructive, 0.15) : focus ? hexA(k.ring, 0.4) : 'transparent';
  return (
    <View style={{ margin: -3, borderWidth: 3, borderColor: ring, borderRadius: 11 }}>
    <View
      style={{
        height: 48,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: invalid ? k.destructive : focus ? k.ring : k.input,
        backgroundColor: k.card,
        paddingHorizontal: 16,
      }}
    >
      <TextInput
        placeholderTextColor={k.mutedFg}
        editable={!readOnly}
        {...props}
        onFocus={(e) => {
          setFocus(true);
          props.onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocus(false);
          props.onBlur?.(e);
        }}
        style={[{ flex: 1, height: '100%', fontFamily: font.regular, fontSize: 14, color: k.foreground }, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object), style]}
      />
      {trailing}
    </View>
    </View>
  );
}

export function PasswordInput({ placeholder = 'Enter password', invalid, ...props }: TextInputProps & { invalid?: boolean }) {
  const k = useAuthColors();
  const [show, setShow] = useState(false);
  return (
    <AuthInput
      {...props}
      placeholder={placeholder}
      invalid={invalid}
      secureTextEntry={!show}
      autoCapitalize="none"
      autoCorrect={false}
      trailing={
        <Pressable accessibilityRole="button" accessibilityLabel={show ? 'Hide password' : 'Show password'} hitSlop={10} onPress={() => setShow((s) => !s)}>
          <Animated.View key={String(show)} entering={ZoomIn.duration(150)}>
            {show ? <EyeOff size={17} color={k.mutedFg} /> : <Eye size={17} color={k.mutedFg} />}
          </Animated.View>
        </Pressable>
      }
    />
  );
}

/** Four bars + "Too short / Weak / Fair / Good / Strong" (the website's rules). */
export function StrengthMeter({ value }: { value: string }) {
  const k = useAuthColors();
  if (!value) return null;
  let n = 0;
  if (value.length >= 8) n++;
  if (value.length >= 12) n++;
  if (/[A-Z]/.test(value) && /[a-z]/.test(value)) n++;
  if (/\d/.test(value) && /[^A-Za-z0-9]/.test(value)) n++;
  const label = ['Too short', 'Weak', 'Fair', 'Good', 'Strong'][n]!;
  const color = n <= 1 ? k.destructive : n === 2 ? k.warning : k.success;
  return (
    <Animated.View entering={FadeIn.duration(200)} style={{ marginTop: 10 }}>
      <View style={{ flexDirection: 'row', gap: 4 }}>
        {[0, 1, 2, 3].map((i) => (
          <View key={i} style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: k.muted, overflow: 'hidden' }}>
            <View style={{ width: i < n ? '100%' : '0%', height: '100%', borderRadius: 2, backgroundColor: color }} />
          </View>
        ))}
      </View>
      <T size={12} color={k.mutedFg} style={{ marginTop: 6 }}>
        {label}
        {value.length < 8 ? ' · use at least 8 characters' : ''}
      </T>
    </Animated.View>
  );
}

/** Six code boxes over one hidden field (so paste and iOS/Android code autofill work). */
export function CodeInput({ value, onChange, onComplete, invalid, disabled }: { value: string; onChange: (v: string) => void; onComplete?: (v: string) => void; invalid?: boolean; disabled?: boolean }) {
  const k = useAuthColors();
  const ref = useRef<TextInputInstance>(null);
  const [focus, setFocus] = useState(true);
  const shake = useShake(invalid);
  return (
    <Animated.View style={[{ alignItems: 'center' }, shake]}>
      <Pressable accessibilityLabel="6-digit code" onPress={() => ref.current?.focus()} style={{ flexDirection: 'row', gap: 8 }}>
        {Array.from({ length: 6 }, (_, i) => {
          const ch = value[i];
          const active = focus && (i === value.length || (i === 5 && value.length === 6));
          return (
            <View
              key={i}
              style={{
                width: 48,
                height: 48,
                borderRadius: 8,
                borderWidth: active ? 2 : 1,
                borderColor: invalid ? k.destructive : active ? k.ring : ch ? (k === DARK ? 'rgba(238,241,234,0.25)' : 'rgba(22,27,29,0.25)') : k.input,
                backgroundColor: ch ? k.muted : k.card,
                alignItems: 'center',
                justifyContent: 'center',
                opacity: disabled ? 0.5 : 1,
              }}
            >
              {ch ? (
                <Animated.View entering={ZoomIn.duration(150)}>
                  <T size={20} weight="semibold" color={k.foreground}>
                    {ch}
                  </T>
                </Animated.View>
              ) : null}
            </View>
          );
        })}
      </Pressable>
      <TextInput
        ref={ref}
        value={value}
        onChangeText={(t) => {
          const v = t.replace(/\D/g, '').slice(0, 6);
          onChange(v);
          if (v.length === 6 && value.length < 6) onComplete?.(v);
        }}
        onFocus={() => setFocus(true)}
        onBlur={() => setFocus(false)}
        editable={!disabled}
        autoFocus
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        autoComplete="one-time-code"
        maxLength={6}
        caretHidden
        style={{ position: 'absolute', width: 1, height: 1, opacity: 0 }}
      />
    </Animated.View>
  );
}

/** "Didn't get it? Resend in 0:30", then "Send a new code". */
export function Resend({ onResend }: { onResend: () => Promise<void> }) {
  const k = useAuthColors();
  const [left, setLeft] = useState(30);
  const [sending, setSending] = useState(false);
  useEffect(() => {
    if (left <= 0) return;
    const t = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [left]);
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 4 }}>
      <T size={14} color={k.mutedFg}>
        Didn’t get it?
      </T>
      {left > 0 ? (
        <T size={14} color={k.mutedFg} tabular>
          Resend in 0:{String(left).padStart(2, '0')}
        </T>
      ) : (
        <Pressable
          accessibilityRole="button"
          disabled={sending}
          onPress={async () => {
            setSending(true);
            try {
              await onResend();
              setLeft(30);
            } catch {
              // the screen shows the error
            } finally {
              setSending(false);
            }
          }}
        >
          <T size={14} weight="medium" color={k.foreground}>
            {sending ? 'Sending…' : 'Send a new code'}
          </T>
        </Pressable>
      )}
    </View>
  );
}

// ── Buttons ───────────────────────────────────────────────────────────────
export function PrimaryButton({ label, onPress, loading, done, disabled }: { label: string; onPress: () => void; loading?: boolean; done?: boolean; disabled?: boolean }) {
  const k = useAuthColors();
  const off = disabled || loading || done;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!off, busy: !!loading }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => ({
        height: 48,
        borderRadius: 8,
        backgroundColor: k.primaryBg,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: disabled && !loading && !done ? 0.5 : 1,
        transform: [{ scale: pressed ? 0.985 : 1 }],
        shadowColor: '#0d1112',
        shadowOpacity: k === DARK ? 0 : 0.35,
        shadowRadius: 10,
        shadowOffset: { width: 0, height: 8 },
        elevation: k === DARK ? 0 : 4,
      })}
    >
      {done ? (
        <Animated.View entering={ZoomIn.duration(200)}>
          <Check size={18} color={k.primaryFg} strokeWidth={2.5} />
        </Animated.View>
      ) : loading ? (
        <ActivityIndicator color={k.primaryFg} />
      ) : (
        <T size={15} weight="medium" color={k.primaryFg}>
          {label}
        </T>
      )}
    </Pressable>
  );
}

export function SecondaryButton({ label, onPress }: { label: string; onPress: () => void }) {
  const k = useAuthColors();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => ({
        height: 48,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: k.input,
        backgroundColor: k.muted,
        alignItems: 'center',
        justifyContent: 'center',
        transform: [{ scale: pressed ? 0.985 : 1 }],
      })}
    >
      <T size={14} weight="medium" color={k.foreground}>
        {label}
      </T>
    </Pressable>
  );
}

export function OrDivider() {
  const k = useAuthColors();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginVertical: 24 }}>
      <View style={{ flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: k.border }} />
      <T size={12} color={k.mutedFg}>
        Or
      </T>
      <View style={{ flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: k.border }} />
    </View>
  );
}

/** The blue "Edit" chip at the end of a read-only field. */
export function EditChip({ onPress }: { onPress: () => void }) {
  const k = useAuthColors();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Edit" onPress={onPress} style={{ borderRadius: 6, backgroundColor: k.infoSoft, paddingHorizontal: 8, paddingVertical: 4 }}>
      <T size={12} weight="medium" color={k.info}>
        Edit
      </T>
    </Pressable>
  );
}

export function ErrorText({ error }: { error: string | null }) {
  const k = useAuthColors();
  if (!error) return null;
  return (
    <Animated.View entering={FadeIn.duration(150)}>
      <T size={13} color={k.destructive}>
        {error}
      </T>
    </Animated.View>
  );
}

export function LegalLinks() {
  const k = useAuthColors();
  return (
    <View style={{ marginTop: 24, flexDirection: 'row', justifyContent: 'center', alignItems: 'center' }}>
      <Pressable accessibilityRole="link" onPress={() => void Linking.openURL('https://turfsides.com/terms')}>
        <T size={12} color={k.mutedFg} style={{ textDecorationLine: 'underline' }}>
          Terms of Use
        </T>
      </Pressable>
      <T size={12} color={k.border} style={{ marginHorizontal: 8 }}>
        |
      </T>
      <Pressable accessibilityRole="link" onPress={() => void Linking.openURL('https://turfsides.com/privacy')}>
        <T size={12} color={k.mutedFg} style={{ textDecorationLine: 'underline' }}>
          Privacy Policy
        </T>
      </Pressable>
    </View>
  );
}

/** Sign-up's three bars: filled up to the current step. */
export function StepBars({ at }: { at: number }) {
  const k = useAuthColors();
  return (
    <View accessibilityLabel={`Step ${at + 1} of 3`} style={{ flexDirection: 'row', justifyContent: 'center', gap: 6, marginBottom: 32 }}>
      {[0, 1, 2].map((i) => (
        <View key={i} style={{ width: 40, height: 4, borderRadius: 2, backgroundColor: k.muted, overflow: 'hidden' }}>
          <View style={{ width: i <= at ? '100%' : '0%', height: '100%', borderRadius: 2, backgroundColor: k.foreground }} />
        </View>
      ))}
    </View>
  );
}

/** The lime tick shown when the account is ready (with the website's soft lime ring). */
export function DoneTick() {
  return (
    <Animated.View
      entering={ZoomIn.duration(300)}
      style={{ alignSelf: 'center', marginBottom: 24, width: 80, height: 80, borderRadius: 40, backgroundColor: 'rgba(221,248,92,0.25)', alignItems: 'center', justifyContent: 'center' }}
    >
      <View style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: LIME, alignItems: 'center', justifyContent: 'center' }}>
        <Check size={32} color="#161b1d" strokeWidth={2.5} />
      </View>
    </Animated.View>
  );
}

/** Shakes sideways each time `trigger` turns truthy (wrong code, refused password…). */
export function useShake(trigger: unknown) {
  const x = useSharedValue(0);
  useEffect(() => {
    if (!trigger) return;
    x.set(withSequence(withTiming(-8, { duration: 50 }), withTiming(8, { duration: 60 }), withTiming(-5, { duration: 60 }), withTiming(5, { duration: 60 }), withTiming(0, { duration: 50 })));
  }, [trigger, x]);
  return useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));
}
