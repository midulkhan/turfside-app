import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ArrowLeft, MailCheck } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Pressable, TextInput, View, type TextInputInstance } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { Text } from '@/components/ui/text';
import * as api from '@/features/api/client';
import { ApiError } from '@/features/api/types';
import { codeFlow, errorMessage } from '@/features/session/pending-signup';
import { finishAuth } from '@/features/session/auth-gate';
import { useSession } from '@/features/session/session';
import { haptic } from '@/lib/haptics';
import { CODE_KEYS } from '@/lib/keyboard';
import { colors, font, gutter, radius, space } from '@/theme/tokens';
import { createStyles } from '@/theme/styles';

const LEN = 6;

/**
 * The emailed 6-digit code, for signing in and for creating an account. The server enforces
 * expiry (10 min), single use, attempt limits and rate limits; this screen mirrors what it says.
 */
export default function Verify() {
  // Read once when the screen opens: clearing the flow after success must not bounce us to sign-in.
  const [flow] = useState(codeFlow.get);
  const { signIn } = useSession();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string>();
  const [locked, setLocked] = useState(false);
  const [left, setLeft] = useState(Math.max(flow?.resendIn ?? 30, 30));
  const [devCode, setDevCode] = useState(flow?.devCode ?? '');
  const [sentTo, setSentTo] = useState(flow?.sentTo ?? '');
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const input = useRef<TextInputInstance>(null);

  // Opened without a flow (app restarted, or a stale link): start again.
  useEffect(() => {
    if (!flow) router.replace('/sign-in');
  }, [flow]);

  useEffect(() => {
    if (left <= 0) return;
    const t = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [left]);

  if (!flow) return null;
  const isSignup = flow.mode === 'signup';

  const submit = async (value = code) => {
    if (value.length !== LEN || locked || loading) return;
    setLoading(true);
    try {
      const auth = isSignup ? await api.signupVerify(flow.ticket, value) : await api.emailVerify(flow.ticket, value);
      haptic.success();
      codeFlow.clear();
      await signIn(auth);
      finishAuth(); // back to where they were, or Explore
    } catch (e) {
      haptic.error();
      // Too many wrong codes, or the code ran out: only a new code helps now.
      const dead = e instanceof ApiError && (e.code === 'rate_limited' || (e.code === 'invalid' && e.field !== 'code'));
      if (dead) setLocked(true);
      // An account was created with this email or number meanwhile: back to the form.
      if (e instanceof ApiError && e.code === 'conflict') {
        codeFlow.clear();
        router.back();
      }
      setError(errorMessage(e));
      setCode('');
      setLoading(false);
    }
  };

  const resend = async () => {
    if (left > 0 || resending) return;
    setResending(true);
    setError(undefined);
    try {
      const res = await api.resendCode(flow.ticket);
      codeFlow.update({ sentTo: res.email, devCode: res.devCode });
      setSentTo(res.email);
      setDevCode(res.devCode ?? '');
      setLocked(false);
      setCode('');
      setLeft(Math.max(res.resendIn, 30));
      input.current?.focus();
    } catch (e) {
      // The request itself expired (30 min) or was replaced: start again from the email screen.
      if (e instanceof ApiError && e.code === 'invalid') {
        codeFlow.clear();
        router.back();
        return;
      }
      setError(errorMessage(e));
      setLeft(30);
    } finally {
      setResending(false);
    }
  };

  const changeEmail = () => {
    codeFlow.clear();
    if (router.canGoBack()) router.back();
    else router.replace(isSignup ? '/sign-up' : '/sign-in');
  };

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="light" />
      <View style={styles.top}>
        <IconButton icon={ArrowLeft} label="Go back" variant="dark" onPress={changeEmail} style={styles.back} />
      </View>
      <View style={styles.body}>
        <View style={styles.badge}>
          <MailCheck size={28} color={colors.charcoal} strokeWidth={2} />
        </View>
        <Text variant="h1" color={colors.textOnDark}>
          Check your email
        </Text>
        <Text variant="body" color={colors.textOnDarkMuted}>
          We sent a 6-digit code to{' '}
          <Text variant="bodyStrong" color={colors.textOnDark}>
            {sentTo}
          </Text>
          . It expires in 10 minutes. Can’t see it? Check your spam folder.
        </Text>

        <Pressable onPress={() => input.current?.focus()} style={styles.cells} accessibilityLabel="Verification code" disabled={locked}>
          {Array.from({ length: LEN }).map((_, i) => {
            const ch = code[i];
            const active = i === code.length && !locked;
            return (
              <View key={i} style={[styles.cell, active && styles.cellActive, !!error && styles.cellError, locked && styles.cellLocked]}>
                <Text variant="h2" color={colors.textOnDark}>
                  {ch ?? ''}
                </Text>
              </View>
            );
          })}
        </Pressable>
        <TextInput
          ref={input}
          value={code}
          onChangeText={(v) => {
            const digits = v.replace(/\D/g, '').slice(0, LEN);
            setCode(digits);
            setError(undefined);
            if (digits.length === LEN) submit(digits);
          }}
          autoFocus
          keyboardType={CODE_KEYS}
          textContentType="oneTimeCode"
          autoComplete="one-time-code"
          maxLength={LEN}
          style={styles.hidden}
          editable={!locked}
        />
        {error ? (
          <Text variant="label" color="#FF8A80" accessibilityLiveRegion="polite">
            {error}
          </Text>
        ) : devCode ? (
          // Only test servers send this, when the email could not go out. Production never does.
          <Text variant="caption" color={colors.textOnDarkMuted}>
            Test code: {devCode}
          </Text>
        ) : null}

        <Button
          label={isSignup ? 'Create my account' : 'Sign in'}
          onPress={() => submit()}
          loading={loading}
          disabled={code.length !== LEN || locked}
        />
        <Pressable disabled={left > 0 || resending} onPress={resend} style={styles.resend} accessibilityRole="button">
          <Text variant="bodyStrong" color={left > 0 ? colors.textOnDarkMuted : colors.lime}>
            {resending ? 'Sending…' : left > 0 ? `Send a new code in 0:${String(left).padStart(2, '0')}` : 'Send a new code'}
          </Text>
        </Pressable>
        <Pressable accessibilityRole="link" onPress={changeEmail} style={styles.resend}>
          <Text variant="label" color={colors.textOnDarkMuted} align="center">
            Wrong email?{' '}
            <Text variant="labelStrong" color={colors.textOnDark}>
              Change it
            </Text>
          </Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = createStyles(() => ({
  root: { flex: 1, backgroundColor: colors.deep },
  top: { paddingHorizontal: gutter, paddingTop: space[2] },
  back: { borderColor: colors.borderOnDark, backgroundColor: colors.inkRaised },
  body: { paddingHorizontal: gutter, gap: space[4], marginTop: space[6] },
  badge: { width: 56, height: 56, borderRadius: radius.pill, backgroundColor: colors.lime, alignItems: 'center', justifyContent: 'center' },
  cells: { flexDirection: 'row', gap: space[2], marginTop: space[3] },
  cell: {
    flex: 1,
    aspectRatio: 0.82,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderOnDark,
    backgroundColor: colors.inkRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cellActive: { borderColor: colors.lime },
  cellError: { borderColor: '#FF8A80' },
  cellLocked: { opacity: 0.5 },
  hidden: { position: 'absolute', opacity: 0, height: 1, width: 1, fontFamily: font.regular },
  resend: { alignSelf: 'center', minHeight: 44, justifyContent: 'center' },
}));
