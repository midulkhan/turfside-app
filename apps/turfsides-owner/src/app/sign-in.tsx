import { router } from 'expo-router';
import { KeyRound, Lock, Mail, ShieldCheck } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import * as api from '@/api/client';
import { useSession } from '@/api/session';
import { ApiError, type LoginResult, type Session } from '@/api/types';
import {
  AuthInput,
  AuthShell,
  AuthStep,
  AuthTitle,
  CodeInput,
  EditChip,
  ErrorText,
  IconTile,
  LegalLinks,
  OrDivider,
  PasswordInput,
  PrimaryButton,
  Resend,
  SecondaryButton,
  StrengthMeter,
  Strong,
  useAuthColors,
  useIconColor,
  useShake,
} from '@/ui/auth';
import { T } from '@/ui/kit';

/** Sign in, step by step, exactly like the owner website (manage.turfsides.com/login). */
const STEPS = ['identify', 'password', 'code', 'forgot', 'resetCode', 'reset'] as const;
type Step = (typeof STEPS)[number];
/** The step that back (swipe or Android back) returns to. */
const BACK: Record<Step, Step | null> = { identify: null, password: 'identify', code: 'password', forgot: 'identify', resetCode: 'forgot', reset: 'resetCode' };
const NOT_OWNER = 'This account isn’t a turf owner account. Sign in with the account you use for the owner dashboard.';
const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());
const message = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong. Try again.');

export default function SignIn() {
  const k = useAuthColors();
  const icon = useIconColor();
  const { start, notice } = useSession();
  const [step, setStep] = useState<Step>('identify');
  const [dir, setDir] = useState(1);
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [challenge, setChallenge] = useState<{ value: string; to?: string; devCode?: string } | null>(null);
  const [code, setCode] = useState('');
  const [email, setEmail] = useState('');
  const [devCode, setDevCode] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState(0);
  const shake = useShake(errors);

  const go = (s: Step) => {
    if (s === 'forgot' && !email && identifier.includes('@')) setEmail(identifier.trim());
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
  const afterLogin = async (r: LoginResult) => {
    if ('otpRequired' in r) {
      setChallenge({ value: r.challenge, to: r.to, devCode: r.devCode });
      setCode('');
      go('code');
    } else await finish(r);
  };

  // The new-password step only appears once the emailed code is confirmed.
  const checkResetCode = (v: string) =>
    run(async () => {
      await api.resetCheck(email.trim(), v);
      go('reset');
    });

  const submit = () => {
    if (step === 'identify') return identifier.trim().length < 3 ? fail(new Error('Enter your email or mobile number.')) : go('password');
    if (step === 'password') return void run(async () => afterLogin(await api.login(identifier.trim(), password)));
    if (step === 'code' && challenge) return void run(async () => finish(await api.loginVerify(challenge.value, code)));
    // Forgot: the server says plainly when no account uses the email (the error shows here).
    if (step === 'forgot')
      return void run(async () => {
        const r = await api.resetStart(email.trim());
        setDevCode(r.devCode);
        setCode('');
        setPassword('');
        go('resetCode');
      });
    if (step === 'resetCode') return void checkResetCode(code);
    if (step === 'reset') return void run(async () => finish(await api.resetVerify(email.trim(), code, password)));
  };

  return (
    <AuthShell aside={{ cta: 'Create account', onPress: () => router.push('/sign-up') }} onBack={BACK[step] && !busy && !done ? () => go(BACK[step]!) : null}>
      <Animated.View style={shake}>
        {step === 'identify' ? (
          <AuthStep id="identify" dir={dir}>
            <IconTile>
              <Mail size={22} color={icon} />
            </IconTile>
            <AuthTitle title="Welcome back" sub="Sign in to manage your turfs on TurfSides" />
            <View style={{ gap: 12 }}>
              {notice ? <ErrorText error={notice} /> : null}
              <AuthInput
                value={identifier}
                onChangeText={setIdentifier}
                placeholder="Email or mobile number"
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                textContentType="username"
                autoComplete="username"
                autoFocus
                returnKeyType="next"
                onSubmitEditing={submit}
                invalid={!!error}
              />
              <ErrorText error={error} />
              <PrimaryButton label="Continue" onPress={submit} />
            </View>
            <OrDivider />
            <SecondaryButton label="Forgot your password?" onPress={() => go('forgot')} />
          </AuthStep>
        ) : null}

        {step === 'password' ? (
          <AuthStep id="password" dir={dir}>
            <IconTile>
              <Lock size={22} color={icon} />
            </IconTile>
            <AuthTitle title="Enter your password" sub="The one you use for TurfSides" />
            <View style={{ gap: 12 }}>
              <AuthInput value={identifier} readOnly accessibilityLabel="Account" trailing={<EditChip onPress={() => go('identify')} />} />
              <PasswordInput
                value={password}
                onChangeText={setPassword}
                autoComplete="current-password"
                textContentType="password"
                autoFocus
                returnKeyType="go"
                onSubmitEditing={submit}
                invalid={!!error}
              />
              <ErrorText error={error} />
              <PrimaryButton label="Sign in" onPress={submit} loading={busy} done={done} disabled={!password} />
            </View>
            <OrDivider />
            <SecondaryButton label="Reset password with a code" onPress={() => go('forgot')} />
          </AuthStep>
        ) : null}

        {step === 'code' && challenge ? (
          <AuthStep id="code" dir={dir}>
            <IconTile>
              <ShieldCheck size={22} color={icon} />
            </IconTile>
            <AuthTitle
              title="Check your email"
              sub={
                <>
                  We sent a 6-digit code{challenge.to ? ' to ' : ''}
                  {challenge.to ? <Strong>{challenge.to}</Strong> : null}.
                </>
              }
            />
            <View style={{ gap: 20 }}>
              <CodeInput
                value={code}
                onChange={setCode}
                invalid={!!error}
                disabled={busy || done}
                onComplete={(v) => void run(async () => finish(await api.loginVerify(challenge.value, v)))}
              />
              {challenge.devCode ? (
                <T size={12} color={k.mutedFg} align="center">
                  Test code: {challenge.devCode}
                </T>
              ) : null}
              <ErrorText error={error} />
              <PrimaryButton label="Verify and sign in" onPress={submit} loading={busy} done={done} disabled={code.length !== 6} />
              <Resend
                onResend={async () => {
                  const r = await api.loginResend(challenge.value);
                  if ('otpRequired' in r) setChallenge({ value: r.challenge, to: r.to, devCode: r.devCode });
                }}
              />
            </View>
          </AuthStep>
        ) : null}

        {step === 'forgot' ? (
          <AuthStep id="forgot" dir={dir}>
            <IconTile>
              <KeyRound size={22} color={icon} />
            </IconTile>
            <AuthTitle title="Reset your password" sub="Enter your account’s email address. We’ll send you a 6-digit code." />
            <View style={{ gap: 12 }}>
              <AuthInput
                value={email}
                onChangeText={setEmail}
                placeholder="you@example.com"
                keyboardType="email-address"
                autoCapitalize="none"
                autoComplete="email"
                autoFocus
                returnKeyType="send"
                onSubmitEditing={() => isEmail(email) && submit()}
                invalid={!!error}
              />
              <ErrorText error={error} />
              <PrimaryButton label="Send code" onPress={submit} loading={busy} disabled={!isEmail(email)} />
            </View>
            <OrDivider />
            <SecondaryButton label="Back to sign in" onPress={() => go('identify')} />
          </AuthStep>
        ) : null}

        {step === 'resetCode' ? (
          <AuthStep id="resetCode" dir={dir}>
            <IconTile>
              <ShieldCheck size={22} color={icon} />
            </IconTile>
            <AuthTitle
              title="Check your email"
              sub={
                <>
                  We sent a 6-digit code to <Strong>{email.trim()}</Strong>.
                </>
              }
            />
            <View style={{ gap: 20 }}>
              <CodeInput value={code} onChange={setCode} invalid={!!error} disabled={busy} onComplete={(v) => void checkResetCode(v)} />
              {devCode ? (
                <T size={12} color={k.mutedFg} align="center">
                  Test code: {devCode}
                </T>
              ) : null}
              <ErrorText error={error} />
              <PrimaryButton label="Continue" onPress={submit} loading={busy} disabled={code.length !== 6} />
              <Resend
                onResend={async () => {
                  const r = await api.resetStart(email.trim());
                  setDevCode(r.devCode);
                }}
              />
            </View>
            <OrDivider />
            <SecondaryButton label="Use a different email" onPress={() => go('forgot')} />
          </AuthStep>
        ) : null}

        {step === 'reset' ? (
          <AuthStep id="reset" dir={dir}>
            <IconTile>
              <Lock size={22} color={icon} />
            </IconTile>
            <AuthTitle title="Create a new password" sub="Code confirmed. Choose a new password with at least 8 characters." />
            <View style={{ gap: 16 }}>
              <View>
                <PasswordInput
                  value={password}
                  onChangeText={setPassword}
                  placeholder="New password"
                  autoComplete="new-password"
                  textContentType="newPassword"
                  autoFocus
                  returnKeyType="go"
                  onSubmitEditing={() => password.length >= 8 && submit()}
                />
                <StrengthMeter value={password} />
              </View>
              <ErrorText error={error} />
              <PrimaryButton label="Save and sign in" onPress={submit} loading={busy} done={done} disabled={password.length < 8} />
              <T size={12} color={k.mutedFg} align="center">
                Saving signs you out on every other device.
              </T>
            </View>
          </AuthStep>
        ) : null}
      </Animated.View>
      <LegalLinks />
    </AuthShell>
  );
}
