import { router, useLocalSearchParams } from 'expo-router';
import { ArrowRight, LogIn } from 'lucide-react-native';
import { useState } from 'react';
import * as WebBrowser from 'expo-web-browser';
import { Pressable, View } from 'react-native';

import { Alert } from '@/components/ui/dialog';
import { AuthShell } from '@/components/auth/auth-shell';
import { SocialButtons } from '@/components/auth/social-buttons';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input, PhoneInput } from '@/components/ui/input';
import { Text } from '@/components/ui/text';
import * as api from '@/features/api/client';
import { ApiError } from '@/features/api/types';
import { codeFlow, errorMessage } from '@/features/session/pending-signup';
import { haptic } from '@/lib/haptics';
import { cleanEmail, isBdMobile, isEmail, isName } from '@/lib/validation';
import { colors, radius, space } from '@/theme/tokens';
import { createStyles } from '@/theme/styles';

/**
 * Create an account: name, mobile number (contact details for bookings and squads) and email.
 * No password: we email a 6-digit code, and the account is created once that code is entered.
 */
export default function SignUp() {
  // Arriving from sign-in's "no account with this email": the email is filled in.
  const params = useLocalSearchParams<{ email?: string }>();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState(params.email ?? '');
  const [agree, setAgree] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  // "Already has an account" from the server, pinned to the field it's about until that field changes.
  const [taken, setTaken] = useState<{ field: 'phone' | 'email'; message: string; conflict: boolean } | null>(null);

  const errors = {
    name: !isName(name) ? 'Enter your full name.' : undefined,
    phone: !isBdMobile(phone) ? 'Enter a valid 10-digit mobile number (1XXXXXXXXX).' : undefined,
    email: !isEmail(email) ? 'Enter a valid email address.' : undefined,
  };
  const valid = !Object.values(errors).some(Boolean) && agree;

  const submit = async () => {
    setSubmitted(true);
    if (!valid || loading) {
      haptic.error();
      return;
    }
    setLoading(true);
    const typed = cleanEmail(email);
    try {
      const res = await api.signupStart({ name: name.trim(), phone, email: typed });
      codeFlow.set({ mode: 'signup', ticket: res.ticket, sentTo: res.email, email: typed, resendIn: res.resendIn, devCode: res.devCode });
      router.push('/verify');
    } catch (e) {
      haptic.error();
      // Email or number already registered (or the email can't receive mail): say so on that field.
      if (e instanceof ApiError && (e.code === 'conflict' || e.code === 'invalid') && (e.field === 'phone' || e.field === 'email'))
        setTaken({ field: e.field, message: e.message, conflict: e.code === 'conflict' });
      else Alert.alert('Couldn’t create your account', errorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  const show = (k: keyof typeof errors) => (taken?.field === k ? taken.message : submitted ? errors[k] : undefined);
  const signInInstead = () => router.replace({ pathname: '/sign-in', params: { email: cleanEmail(email) } });

  return (
    <AuthShell title="Create account" subtitle="Your next game starts here." corner={{ label: 'Sign in', href: '/sign-in' }} wave="b">
      <View style={styles.form}>
        <Input
          tone="dark"
          label="Full name"
          placeholder="Enter your full name"
          value={name}
          onChangeText={setName}
          autoComplete="name"
          textContentType="name"
          autoCapitalize="words"
          maxLength={80}
          error={show('name')}
        />
        <Input
          tone="dark"
          label="Email"
          placeholder="you@example.com"
          value={email}
          onChangeText={(v) => {
            setEmail(v);
            if (taken?.field === 'email') setTaken(null);
          }}
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          textContentType="emailAddress"
          maxLength={254}
          error={show('email')}
        />
        <PhoneInput
          tone="dark"
          label="Mobile number"
          hint="So the turf and your squad can reach you."
          value={phone}
          onChangeText={(v) => {
            setPhone(v);
            if (taken?.field === 'phone') setTaken(null);
          }}
          error={show('phone')}
        />
        <Checkbox tone="dark" checked={agree} onChange={setAgree}>
          <Text variant="label" color={submitted && !agree ? '#FF8A80' : colors.textOnDark}>
            I agree to the{' '}
            <Text variant="labelStrong" color={colors.textOnDark} style={styles.u}>
              Terms
            </Text>{' '}
            &{' '}
            <Text
              variant="labelStrong"
              color={colors.textOnDark}
              style={styles.u}
              accessibilityRole="link"
              onPress={() => void WebBrowser.openBrowserAsync('https://turfsides.com/privacy').catch(() => {})}
            >
              Privacy Policy
            </Text>
            .
          </Text>
        </Checkbox>
        {taken?.conflict && taken.field === 'email' ? (
          <View style={styles.taken} accessibilityLiveRegion="polite">
            <Text variant="label" color={colors.textOnDark} style={styles.flex}>
              This email already has a TurfSides account.
            </Text>
            <Button label="Sign in instead" icon={LogIn} variant="primary" small onPress={signInInstead} />
          </View>
        ) : null}
        <Button label="Continue" trailingIcon={ArrowRight} onPress={submit} loading={loading} />
        <Text variant="label" color={colors.textOnDarkMuted} align="center">
          No password needed. We’ll email you a 6-digit code to confirm it’s you.
        </Text>
      </View>

      <SocialButtons caption="or sign up with" onPress={() => Alert.alert('Coming soon', 'Sign up with your email for now.')} />

      <View style={styles.links}>
        <Pressable accessibilityRole="link" onPress={() => router.replace('/sign-in')} hitSlop={8}>
          <Text variant="body" color={colors.textOnDark}>
            Already a member?{' '}
            <Text variant="bodyStrong" color={colors.lime}>
              Sign in
            </Text>
          </Text>
        </Pressable>
      </View>
    </AuthShell>
  );
}

const styles = createStyles(() => ({
  form: { gap: space[4] },
  flex: { flex: 1 },
  taken: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    padding: space[3],
    paddingLeft: space[4],
    borderRadius: radius.lg,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  links: { gap: space[4], alignItems: 'center', marginTop: space[2] },
  u: { textDecorationLine: 'underline' },
}));
