import { useMutation } from '@tanstack/react-query';
import { router } from 'expo-router';
import { Check, Phone, UserRound } from 'lucide-react-native';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Alert } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Overline, ScreenHeader } from '@/components/ui/headers';
import { EmailConfirm } from '@/components/auth/email-confirm';
import { Input, PhoneInput } from '@/components/ui/input';
import { StickyHeader, useScrolled } from '@/components/ui/sticky-header';
import { Text } from '@/components/ui/text';
import * as api from '@/features/api/client';
import { errorMessage } from '@/features/session/pending-signup';
import { useSession } from '@/features/session/session';
import { haptic } from '@/lib/haptics';
import { isBdMobile, isName } from '@/lib/validation';
import { createStyles } from '@/theme/styles';
import { colors, gutter, radius, space } from '@/theme/tokens';

const pretty = (p: string) => (p.length === 10 ? `+880 ${p.slice(0, 4)} ${p.slice(4)}` : `+880 ${p}`);

/** Edit your name, and change your mobile number (confirmed with a code from your email). */
export default function EditProfile() {
  const insets = useSafeAreaInsets();
  const scrolled = useScrolled();
  return (
    <View style={styles.root}>
      <StickyHeader progress={scrolled.progress}>
        <ScreenHeader title="Edit profile" onBack={() => router.back()} />
      </StickyHeader>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          onScroll={scrolled.onScroll}
          scrollEventThrottle={16}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space[8] }]}>
          <Overline>Your name</Overline>
          <Card style={styles.card}>
            <NameForm />
          </Card>

          <Overline>Mobile number</Overline>
          <Card style={styles.card}>
            <PhoneForm />
          </Card>
          <Text variant="caption" color={colors.textMuted} style={styles.note}>
            Turfs and your squad use this number to reach you about your games.
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

function NameForm() {
  const { user, updateUser } = useSession();
  const [name, setName] = useState(user?.name ?? '');
  const [submitted, setSubmitted] = useState(false);
  const save = useMutation({
    mutationFn: () => api.updateProfile({ name: name.trim() }),
    onSuccess: (u) => {
      haptic.success();
      updateUser(u);
      setSubmitted(false);
    },
    onError: () => haptic.error(),
  });
  const changed = name.trim() !== (user?.name ?? '');
  const error = submitted && !isName(name) ? 'Enter your name (at least 2 letters).' : undefined;
  const submit = () => {
    setSubmitted(true);
    if (!isName(name)) return haptic.error();
    save.mutate();
  };
  return (
    <View style={styles.form}>
      <Input
        label="Full name"
        icon={UserRound}
        value={name}
        onChangeText={setName}
        maxLength={80}
        autoCapitalize="words"
        autoComplete="name"
        textContentType="name"
        returnKeyType="done"
        onSubmitEditing={() => changed && submit()}
        error={error ?? (save.isError ? errorMessage(save.error) : undefined)}
      />
      {save.isSuccess && !changed ? (
        <View style={styles.saved}>
          <Check size={16} color={colors.limeText} strokeWidth={2.4} />
          <Text variant="labelStrong" color={colors.limeText}>
            Saved
          </Text>
        </View>
      ) : (
        <Button label="Save name" small onPress={submit} loading={save.isPending} disabled={!changed} />
      )}
    </View>
  );
}

function PhoneForm() {
  const { user, updateUser } = useSession();
  const [phone, setPhone] = useState('');
  const [submitted, setSubmitted] = useState(false);
  // Remounts the confirm step after a change, so the next change starts with a fresh code.
  const [round, setRound] = useState(0);

  const change = useMutation({
    mutationFn: (v: { ticket: string; code: string }) => api.changePhone(phone, v.ticket, v.code),
    onSuccess: (u) => {
      haptic.success();
      updateUser(u);
      Alert.alert('Number updated', `Your mobile number is now ${pretty(u.phone)}.`);
      setPhone('');
      setSubmitted(false);
      setRound((r) => r + 1);
      change.reset();
    },
    onError: () => haptic.error(),
  });

  const valid = isBdMobile(phone) && phone !== user?.phone;
  const phoneError = submitted && !isBdMobile(phone) ? 'Enter a valid mobile number.' : phone && phone === user?.phone ? 'That’s already your number.' : undefined;

  return (
    <View style={styles.form}>
      <View style={styles.current}>
        <View style={styles.currentIcon}>
          <Phone size={18} color={colors.ink} strokeWidth={1.8} />
        </View>
        <View style={styles.flex}>
          <Text variant="caption" color={colors.textMuted}>
            Current number
          </Text>
          <Text variant="bodyStrong">{user?.phone ? pretty(user.phone) : '—'}</Text>
        </View>
      </View>
      <PhoneInput
        label="New number"
        value={phone}
        onChangeText={(v) => {
          setPhone(v);
          change.reset();
        }}
        error={phoneError}
      />
      <EmailConfirm
        key={round}
        action="Change number"
        canStart={valid}
        onStartBlocked={() => setSubmitted(true)}
        onConfirm={(ticket, code) => {
          setSubmitted(true);
          if (valid) change.mutate({ ticket, code });
        }}
        busy={change.isPending}
        error={change.isError ? errorMessage(change.error) : undefined}
      />
    </View>
  );
}

const styles = createStyles(() => ({
  root: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1 },
  content: { paddingHorizontal: gutter, paddingTop: space[2], gap: space[3] },
  card: { padding: space[4] },
  form: { gap: space[3] },
  head: { gap: 2 },
  note: { paddingHorizontal: space[1] },
  saved: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space[2], height: 44 },
  links: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: space[1], paddingTop: space[1] },
  current: { flexDirection: 'row', alignItems: 'center', gap: space[3], paddingBottom: space[1] },
  currentIcon: { width: 36, height: 36, borderRadius: radius.pill, backgroundColor: colors.limeSoft, alignItems: 'center', justifyContent: 'center' },
}));
