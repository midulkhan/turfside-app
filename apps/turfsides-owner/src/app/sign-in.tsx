import { router } from 'expo-router';
import { Mail, ShieldCheck } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import * as api from '@/api/client';
import { useSession } from '@/api/session';
import { ApiError, type Session } from '@/api/types';
import {
  AuthInput,
  AuthShell,
  AuthStep,
  AuthTitle,
  CodeInput,
  ErrorText,
  IconTile,
  LegalLinks,
  OrDivider,
  PrimaryButton,
  Resend,
  SecondaryButton,
  Strong,
  useAuthColors,
  useIconColor,
  useShake,
} from '@/ui/auth';
import { T } from '@/ui/kit';

/**
 * Owners sign in with their email and a 6-digit code we email them: no password to remember or
 * reset. An email with no account is told so plainly (and pointed to Create account).
 */
const STEPS = ['email', 'code'] as const;
type Step = (typeof STEPS)[number];
const NOT_OWNER = 'This account isn’t a TurfSides Partner account. Sign in with your TurfSides Partner email.';
const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());
const message = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong. Try again.');

export default function SignIn() {
  const k = useAuthColors();
  const icon = useIconColor();
  const { start, notice } = useSession();
  const [step, setStep] = useState<Step>('email');
  const [dir, setDir] = useState(1);
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState<string | undefined>();
  const [ticket, setTicket] = useState('');
  const [devCode, setDevCode] = useState<string | undefined>();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState(0);
  const shake = useShake(errors);

  const go = (s: Step) => {
    setDir(STEPS.indexOf(s) >= STEPS.indexOf(step) ? 1 : -1);
    setError(null);
    setStep(s);
  };
  const fail = (e: unknown) => {
    setError(message(e));
    setErrors((n) => n + 1);
  };
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const finish = async (s: Session) => {
    if (!s.user.roles.includes('owner')) return fail(new Error(NOT_OWNER));
    setDone(true);
    await new Promise((r) => setTimeout(r, 450));
    await start(s);
  };
  const send = async () => {
    const r = await api.emailStart(email.trim());
    setTicket(r.ticket);
    setSentTo(r.email);
    setDevCode(r.devCode);
  };
  const resend = async () => {
    setError(null);
    try {
      // The same ticket stays valid: only the code changes.
      const r = await api.codeResend(ticket);
      setDevCode(r.devCode);
    } catch (e) {
      fail(e);
      throw e; // keeps the Resend timer from restarting
    }
  };
  const verify = (v: string) => run(async () => finish(await api.emailVerify(ticket, v)));

  const submit = () => {
    if (step === 'email') {
      if (!isEmail(email)) return fail(new Error('Enter your email address.'));
      return void run(async () => {
        await send();
        setCode('');
        go('code');
      });
    }
    if (step === 'code') return void verify(code);
  };

  return (
    <AuthShell aside={{ cta: 'Create account', onPress: () => router.push('/sign-up') }} onBack={step === 'code' && !busy && !done ? () => go('email') : null}>
      <Animated.View style={shake}>
        {step === 'email' ? (
          <AuthStep id="email" dir={dir}>
            <IconTile>
              <Mail size={22} color={icon} />
            </IconTile>
            <AuthTitle title="Welcome back" sub="Enter your email. We’ll send you a 6-digit code to sign in." />
            <View style={{ gap: 12 }}>
              {notice ? <ErrorText error={notice} /> : null}
              <AuthInput
                value={email}
                onChangeText={setEmail}
                placeholder="you@example.com"
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                textContentType="emailAddress"
                autoComplete="email"
                autoFocus
                returnKeyType="send"
                onSubmitEditing={submit}
                invalid={!!error}
              />
              <ErrorText error={error} />
              <PrimaryButton label="Send code" onPress={submit} loading={busy} disabled={!isEmail(email)} />
            </View>
            <OrDivider />
            <SecondaryButton label="New to TurfSides? Create account" onPress={() => router.push('/sign-up')} />
          </AuthStep>
        ) : null}

        {step === 'code' ? (
          <AuthStep id="code" dir={dir}>
            <IconTile>
              <ShieldCheck size={22} color={icon} />
            </IconTile>
            <AuthTitle
              title="Check your email"
              sub={
                <>
                  We sent a 6-digit code to <Strong>{sentTo ?? email.trim()}</Strong>.
                </>
              }
            />
            <View style={{ gap: 20 }}>
              <CodeInput value={code} onChange={setCode} invalid={!!error} disabled={busy || done} onComplete={(v) => void verify(v)} />
              {devCode ? (
                <T size={12} color={k.mutedFg} align="center">
                  Test code: {devCode}
                </T>
              ) : null}
              <ErrorText error={error} />
              <PrimaryButton label="Verify and sign in" onPress={submit} loading={busy} done={done} disabled={code.length !== 6} />
              <Resend onResend={resend} />
            </View>
            <OrDivider />
            <SecondaryButton label="Use a different email" onPress={() => go('email')} />
          </AuthStep>
        ) : null}
      </Animated.View>
      <LegalLinks />
    </AuthShell>
  );
}
