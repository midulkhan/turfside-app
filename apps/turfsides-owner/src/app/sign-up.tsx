import { Stack } from 'expo-router';
import { ShieldCheck } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import * as api from '@/api/client';
import { validBdPhone } from '@/lib/format';
import { useSession } from '@/api/session';
import { ApiError } from '@/api/types';
import {
  AuthInput,
  AuthShell,
  AuthStep,
  AuthTitle,
  CodeInput,
  DoneTick,
  ErrorText,
  IconTile,
  LegalLinks,
  OrDivider,
  PitchIcon,
  PrimaryButton,
  Resend,
  SecondaryButton,
  StepBars,
  Strong,
  useAuthColors,
  useIconColor,
  useShake,
} from '@/ui/auth';
import { goBack, T } from '@/ui/kit';

/** Owner sign-up: details → emailed code → account. No password: owners sign in with an emailed code. */
const STEPS = ['details', 'verify', 'done'] as const;
type Step = (typeof STEPS)[number];
/** The step that back (swipe or Android back) returns to; from the first step back leaves the screen. */
const BACK: Record<Step, Step | null> = { details: null, verify: 'details', done: null };
const message = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong. Try again.');

export default function SignUp() {
  const k = useAuthColors();
  const icon = useIconColor();
  const { start } = useSession();
  const [step, setStep] = useState<Step>('details');
  const [dir, setDir] = useState(1);
  const [form, setForm] = useState({ name: '', email: '', phone: '' });
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState<string | undefined>();
  const [ticket, setTicket] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState(0);
  const shake = useShake(errors);

  const set = (key: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [key]: v }));
  const go = (s: Step) => {
    setDir(STEPS.indexOf(s) >= STEPS.indexOf(step) ? 1 : -1);
    setError(null);
    setStep(s);
  };
  const fail = (e: unknown) => {
    setError(message(e));
    setErrors((n) => n + 1);
  };
  const startSignup = () => api.signupStart({ name: form.name.trim(), email: form.email.trim(), phone: form.phone });

  const verify = async (c: string) => {
    setBusy(true);
    setError(null);
    try {
      const s = await api.signupVerify(ticket, c);
      go('done');
      setTimeout(() => void start(s), 1400);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    setError(null);
    if (step === 'details') {
      if (form.name.trim().length < 2) return fail(new Error('Enter your name.'));
      if (!/^\S+@\S+\.\S+$/.test(form.email.trim())) return fail(new Error('Enter a valid email address.'));
      if (!validBdPhone(form.phone)) return fail(new Error('Enter a Bangladesh mobile number, like 01712345678.'));
      setBusy(true);
      try {
        const r = await startSignup();
        setTicket(r.ticket);
        setDevCode(r.devCode);
        setCode('');
        go('verify');
      } catch (e) {
        fail(e);
      } finally {
        setBusy(false);
      }
      return;
    }
    if (step === 'verify') return verify(code);
  };

  return (
    <AuthShell aside={{ cta: 'Sign in', onPress: goBack }} onBack={BACK[step] && !busy ? () => go(BACK[step]!) : null}>
      {/* The screen's own swipe-back only on the first step; later steps swipe back a step instead. */}
      <Stack.Screen options={{ gestureEnabled: step === 'details' }} />
      {step !== 'done' ? <StepBars at={STEPS.indexOf(step)} /> : null}
      <Animated.View style={shake}>
        {step === 'details' ? (
          <AuthStep id="details" dir={dir}>
            <IconTile>
              <PitchIcon color={icon} />
            </IconTile>
            <AuthTitle title="List your turf" sub="Create your TurfSides Partner account. Players book and pay in the TurfSides app." />
            <View style={{ gap: 12 }}>
              <AuthInput value={form.name} onChangeText={set('name')} placeholder="Your full name" autoComplete="name" textContentType="name" autoCapitalize="words" autoFocus />
              <AuthInput
                value={form.email}
                onChangeText={set('email')}
                placeholder="Email address"
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="email"
                textContentType="emailAddress"
              />
              <AuthInput
                value={form.phone}
                onChangeText={set('phone')}
                placeholder="Mobile number (017XXXXXXXX)"
                keyboardType="phone-pad"
                autoComplete="tel"
                textContentType="telephoneNumber"
                returnKeyType="next"
                onSubmitEditing={() => void submit()}
                trailing={
                  <T size={12} color={k.mutedFg}>
                    +880
                  </T>
                }
              />
              <ErrorText error={error} />
              <PrimaryButton label="Send code" onPress={() => void submit()} loading={busy} />
            </View>
            <OrDivider />
            <SecondaryButton label="I already have an account" onPress={goBack} />
          </AuthStep>
        ) : null}

        {step === 'verify' ? (
          <AuthStep id="verify" dir={dir}>
            <IconTile>
              <ShieldCheck size={22} color={icon} />
            </IconTile>
            <AuthTitle
              title="Verify your email"
              sub={
                <>
                  Enter the 6-digit code we sent to <Strong>{form.email}</Strong>
                </>
              }
            />
            <View style={{ gap: 20 }}>
              <CodeInput value={code} onChange={setCode} invalid={!!error} disabled={busy} onComplete={(v) => void verify(v)} />
              {devCode ? (
                <T size={12} color={k.mutedFg} align="center">
                  Test code: {devCode}
                </T>
              ) : null}
              <ErrorText error={error} />
              <PrimaryButton label="Create account" onPress={() => void submit()} loading={busy} disabled={code.length !== 6} />
              <Resend
                onResend={async () => {
                  setError(null);
                  try {
                    // The same ticket stays valid: only the code changes.
                    const r = await api.codeResend(ticket);
                    setDevCode(r.devCode);
                  } catch (e) {
                    setError(message(e));
                    throw e; // keeps the Resend timer from restarting
                  }
                }}
              />
            </View>
          </AuthStep>
        ) : null}

        {step === 'done' ? (
          <AuthStep id="done" dir={1}>
            <DoneTick />
            <AuthTitle title="You’re all set" sub="Taking you to your dashboard…" />
          </AuthStep>
        ) : null}
      </Animated.View>
      {step !== 'done' ? <LegalLinks signUp /> : null}
    </AuthShell>
  );
}
