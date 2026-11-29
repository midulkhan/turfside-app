import { Stack } from 'expo-router';
import { Lock, ShieldCheck } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import * as api from '@/api/client';
import { useSession } from '@/api/session';
import { ApiError } from '@/api/types';
import {
  AuthInput,
  AuthShell,
  AuthStep,
  AuthTitle,
  CodeInput,
  DoneTick,
  EditChip,
  ErrorText,
  IconTile,
  LegalLinks,
  OrDivider,
  PasswordInput,
  PitchIcon,
  PrimaryButton,
  Resend,
  SecondaryButton,
  StepBars,
  StrengthMeter,
  Strong,
  useAuthColors,
  useIconColor,
  useShake,
} from '@/ui/auth';
import { goBack, T } from '@/ui/kit';

/** Owner sign-up, exactly like the website (manage.turfsides.com/signup): details → password → email code. */
const STEPS = ['details', 'password', 'verify', 'done'] as const;
type Step = (typeof STEPS)[number];
/** The step that back (swipe or Android back) returns to; from the first step back leaves the screen. */
const BACK: Record<Step, Step | null> = { details: null, password: 'details', verify: 'password', done: null };
const message = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong. Try again.');

export default function SignUp() {
  const k = useAuthColors();
  const icon = useIconColor();
  const { start } = useSession();
  const [step, setStep] = useState<Step>('details');
  const [dir, setDir] = useState(1);
  const [form, setForm] = useState({ name: '', email: '', phone: '' });
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState<string | undefined>();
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
  const startSignup = () => api.signupStart({ ...form, password });

  const verify = async (c: string) => {
    setBusy(true);
    setError(null);
    try {
      const s = await api.signupVerify(form.phone, c);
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
      if (form.phone.replace(/\D/g, '').length < 10) return fail(new Error('Enter your mobile number.'));
      return go('password');
    }
    if (step === 'password') {
      if (password.length < 8) return fail(new Error('Use at least 8 characters.'));
      setBusy(true);
      try {
        const r = await startSignup();
        setDevCode(r.devCode);
        setCode('');
        go('verify');
      } catch (e) {
        // That phone or email already has an owner account: back to the details.
        if (e instanceof ApiError && e.code === 'conflict') go('details');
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
            <AuthTitle title="List your turf" sub="Create your owner account. Players book and pay in the TurfSides app." />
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
              <PrimaryButton label="Continue" onPress={() => void submit()} />
            </View>
            <OrDivider />
            <SecondaryButton label="I already have an account" onPress={goBack} />
          </AuthStep>
        ) : null}

        {step === 'password' ? (
          <AuthStep id="password" dir={dir}>
            <IconTile>
              <Lock size={22} color={icon} />
            </IconTile>
            <AuthTitle title="Create a password" sub="You’ll use this password to sign in to TurfSides" />
            <View style={{ gap: 12 }}>
              <AuthInput value={form.email} readOnly accessibilityLabel="Email" trailing={<EditChip onPress={() => go('details')} />} />
              <View>
                <PasswordInput
                  value={password}
                  onChangeText={setPassword}
                  autoComplete="new-password"
                  textContentType="newPassword"
                  autoFocus
                  returnKeyType="go"
                  onSubmitEditing={() => void submit()}
                  invalid={!!error}
                />
                <StrengthMeter value={password} />
              </View>
              <ErrorText error={error} />
              <PrimaryButton label="Continue" onPress={() => void submit()} loading={busy} disabled={password.length < 8} />
            </View>
            <OrDivider />
            <SecondaryButton label="Change my details" onPress={() => go('details')} />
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
              <Resend onResend={async () => setDevCode((await startSignup()).devCode)} />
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
      {step !== 'done' ? <LegalLinks /> : null}
    </AuthShell>
  );
}
