import { router, useLocalSearchParams } from 'expo-router';
import { ArrowRight, Mail, UserPlus } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { openLegal } from '@/features/legal';
import { Alert } from '@/components/ui/dialog';
import { AuthShell } from '@/components/auth/auth-shell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Text } from '@/components/ui/text';
import * as api from '@/features/api/client';
import { ApiError } from '@/features/api/types';
import { codeFlow, errorMessage } from '@/features/session/pending-signup';
import { haptic } from '@/lib/haptics';
import { cleanEmail, isEmail } from '@/lib/validation';
import { colors, radius, space } from '@/theme/tokens';
import { createStyles } from '@/theme/styles';

/**
 * Sign in with email only: we check there's an account, then email a 6-digit code.
 * No account → we say so here, and offer to create one with the same email.
 */
export default function SignIn() {
  // Arriving from sign-up's "already has an account": the email is filled in.
  const params = useLocalSearchParams<{ email?: string }>();
  const [email, setEmail] = useState(params.email ?? '');
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [noAccount, setNoAccount] = useState<string | null>(null);

  const formatError = submitted && !isEmail(email) ? 'Enter a valid email address.' : undefined;

  const submit = async () => {
    setSubmitted(true);
    if (!isEmail(email) || loading) {
      haptic.error();
      return;
    }
    const typed = cleanEmail(email);
    setLoading(true);
    try {
      const res = await api.emailStart(typed);
      codeFlow.set({ mode: 'signin', ticket: res.ticket, sentTo: res.email, email: typed, resendIn: res.resendIn, devCode: res.devCode });
      router.push('/verify');
    } catch (e) {
      haptic.error();
      if (e instanceof ApiError && e.code === 'not_found' && e.field === 'email') setNoAccount(e.message);
      else Alert.alert('Couldn’t send your code', errorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell title="Sign in" subtitle="Enter your email and we’ll send you a 6-digit code." corner={{ label: 'Sign up', href: '/sign-up' }}>
      <View style={styles.form}>
        <Input
          tone="dark"
          label="Email"
          placeholder="you@example.com"
          icon={Mail}
          value={email}
          onChangeText={(v) => {
            setEmail(v);
            setNoAccount(null);
          }}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="email"
          textContentType="emailAddress"
          inputMode="email"
          maxLength={254}
          returnKeyType="go"
          onSubmitEditing={submit}
          error={noAccount ? 'No account found with this email.' : formatError}
        />
        {noAccount ? (
          <View style={styles.notice} accessibilityLiveRegion="polite">
            <Text variant="label" color={colors.textOnDark}>
              {noAccount}
            </Text>
            <Button
              label="Create an account"
              icon={UserPlus}
              small
              onPress={() => router.replace({ pathname: '/sign-up', params: { email: cleanEmail(email) } })}
            />
          </View>
        ) : null}
        <Button label="Continue" trailingIcon={ArrowRight} onPress={submit} loading={loading} />
        <Text variant="label" color={colors.textOnDarkMuted} align="center">
          No password needed. The code expires in 10 minutes.
        </Text>
      </View>

      <View style={styles.links}>
        <Pressable accessibilityRole="link" onPress={() => router.replace('/sign-up')} hitSlop={8}>
          <Text variant="body" color={colors.textOnDark} align="center">
            New here?{' '}
            <Text variant="bodyStrong" color={colors.lime}>
              Create an account
            </Text>
          </Text>
        </Pressable>
        <Text variant="caption" color={colors.textOnDarkMuted} align="center">
          <Text variant="caption" color={colors.textOnDark} accessibilityRole="link" onPress={() => openLegal('terms')}>
            Terms of Use
          </Text>
          {'  ·  '}
          <Text variant="caption" color={colors.textOnDark} accessibilityRole="link" onPress={() => openLegal('privacy')}>
            Privacy Policy
          </Text>
        </Text>
      </View>
    </AuthShell>
  );
}

const styles = createStyles(() => ({
  form: { gap: space[4] },
  notice: {
    gap: space[3],
    padding: space[4],
    borderRadius: radius.lg,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    alignItems: 'flex-start',
  },
  links: { gap: space[5], alignItems: 'center', marginTop: space[3] },
}));
