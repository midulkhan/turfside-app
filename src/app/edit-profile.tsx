import { useMutation } from '@tanstack/react-query';
import { router } from 'expo-router';
import { Check, UserRound } from 'lucide-react-native';
import { useState } from 'react';
import { KeyboardAvoidingView, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Overline, ScreenHeader } from '@/components/ui/headers';
import { Input, PhoneInput } from '@/components/ui/input';
import { StickyHeader, useScrolled } from '@/components/ui/sticky-header';
import { Text } from '@/components/ui/text';
import * as api from '@/features/api/client';
import { ApiError } from '@/features/api/types';
import { errorMessage } from '@/features/session/pending-signup';
import { useSession } from '@/features/session/session';
import { haptic } from '@/lib/haptics';
import { isBdMobile, isName } from '@/lib/validation';
import { createStyles } from '@/theme/styles';
import { colors, gutter, space } from '@/theme/tokens';

/** Edit your name and mobile number together, one Save. The number is contact only: no code needed. */
export default function EditProfile() {
  const insets = useSafeAreaInsets();
  const scrolled = useScrolled();
  return (
    <View style={styles.root}>
      <StickyHeader progress={scrolled.progress}>
        <ScreenHeader title="Edit profile" onBack={() => router.back()} />
      </StickyHeader>
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <ScrollView
          onScroll={scrolled.onScroll}
          scrollEventThrottle={16}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space[8] }]}>
          <Overline>Your details</Overline>
          <Card style={styles.card}>
            <DetailsForm />
          </Card>
          <Text variant="caption" color={colors.textMuted} style={styles.note}>
            Turfs and your squad use this number to reach you about your games.
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

/** The account's number as the 10 digits PhoneInput works with (1XXXXXXXXX). */
const digits10 = (p?: string | null) => {
  let d = (p ?? '').replace(/\D/g, '');
  if (d.startsWith('880')) d = d.slice(3);
  if (d.startsWith('0')) d = d.slice(1);
  return d.slice(0, 10);
};

function DetailsForm() {
  const { user, updateUser } = useSession();
  const [name, setName] = useState(user?.name ?? '');
  const [phone, setPhone] = useState(digits10(user?.phone));
  const [submitted, setSubmitted] = useState(false);
  const save = useMutation({
    mutationFn: () => api.updateProfile({ name: name.trim(), phone }),
    onSuccess: (u) => {
      haptic.success();
      updateUser(u);
      setName(u.name);
      setPhone(digits10(u.phone));
      setSubmitted(false);
    },
    onError: () => haptic.error(),
  });
  const changed = name.trim() !== (user?.name ?? '') || phone !== digits10(user?.phone);
  const nameError = submitted && !isName(name) ? 'Enter your name (at least 2 letters).' : undefined;
  const phoneError = submitted && !isBdMobile(phone) ? 'Enter a valid mobile number.' : undefined;
  const serverError = save.isError ? errorMessage(save.error) : undefined;
  const serverField = save.error instanceof ApiError ? save.error.field : undefined;
  const submit = () => {
    setSubmitted(true);
    if (!isName(name) || !isBdMobile(phone)) return haptic.error();
    save.mutate();
  };
  return (
    <View style={styles.form}>
      <Input
        label="Full name"
        icon={UserRound}
        value={name}
        onChangeText={(v) => {
          setName(v);
          save.reset();
        }}
        maxLength={80}
        autoCapitalize="words"
        autoComplete="name"
        textContentType="name"
        returnKeyType="next"
        error={nameError ?? (serverField === 'name' ? serverError : undefined)}
      />
      <PhoneInput
        label="Mobile number"
        value={phone}
        onChangeText={(v) => {
          setPhone(v);
          save.reset();
        }}
        error={phoneError ?? (serverField === 'phone' ? serverError : undefined)}
      />
      {serverError && serverField !== 'name' && serverField !== 'phone' ? (
        <Text variant="label" color={colors.danger}>
          {serverError}
        </Text>
      ) : null}
      {save.isSuccess && !changed ? (
        <View style={styles.saved}>
          <Check size={16} color={colors.limeText} strokeWidth={2.4} />
          <Text variant="labelStrong" color={colors.limeText}>
            Saved
          </Text>
        </View>
      ) : (
        <Button label="Save changes" onPress={submit} loading={save.isPending} disabled={!changed} />
      )}
    </View>
  );
}

const styles = createStyles(() => ({
  root: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1 },
  content: { paddingHorizontal: gutter, paddingTop: space[2], gap: space[3] },
  card: { padding: space[4] },
  form: { gap: space[3] },
  note: { paddingHorizontal: space[1] },
  saved: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space[2], height: 44 },
}));
