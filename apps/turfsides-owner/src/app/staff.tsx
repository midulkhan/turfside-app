import { UserPlus } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, RefreshControl, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAddStaff, useRemoveStaff, useStaff } from '@/api/queries';
import { ago, initials } from '@/lib/format';
import { Avatar, Button, Card, ErrorNote, Field, Header, Loading, T } from '@/ui/kit';
import { useTheme } from '@/ui/theme';
import { usePullToRefresh } from '@/lib/use-pull-to-refresh';

/**
 * Staff: people who work the gate. They sign in to TurfSides Partner with their own email and can
 * scan tickets, check players in, add walk-ins and see bookings, but not earnings, stats, prices,
 * turf settings or cancellations.
 */
export default function Staff() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const list = useStaff();
  const pull = usePullToRefresh(list.refetch);
  const add = useAddStaff();
  const remove = useRemoveStaff();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    setError(null);
    add.mutate(
      { name: name.trim(), email: email.trim() },
      {
        onSuccess: (s) => {
          setName('');
          setEmail('');
          Alert.alert('Staff added', `We emailed ${s.email}. They install TurfSides Partner and sign in with that email.`);
        },
        onError: (e) => setError((e as Error).message),
      },
    );
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Header title="Staff" subtitle="People who work the gate" />
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 24, gap: 12 }}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />}
      >
        <Card style={{ gap: 6 }}>
          <T weight="semibold">What staff can do</T>
          <T size={13} color={c.dim}>
            Scan tickets, check players in, add walk-ins and see bookings for your turfs. They can’t see earnings, payouts or stats, change prices or turf settings,
            cancel bookings or add closures.
          </T>
        </Card>

        <Card style={{ gap: 12 }}>
          <T size={16} weight="semibold">
            Add staff
          </T>
          <Field label="Name" value={name} onChangeText={setName} placeholder="Full name" maxLength={80} autoCapitalize="words" />
          <Field
            label="Email"
            value={email}
            onChangeText={setEmail}
            placeholder="name@example.com"
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            hint="They sign in with a code sent to this email."
            error={error}
          />
          <Button
            label="Add staff"
            icon={(fg) => <UserPlus size={17} color={fg} />}
            loading={add.isPending}
            disabled={name.trim().length < 2 || !email.includes('@')}
            onPress={submit}
          />
        </Card>

        {list.isLoading ? (
          <Loading />
        ) : list.error ? (
          <ErrorNote error={list.error} onRetry={() => void list.refetch()} />
        ) : list.data?.length ? (
          <Card style={{ gap: 14 }}>
            <T size={16} weight="semibold">
              Your staff
            </T>
            {list.data.map((s) => (
              <View key={s.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <Avatar text={initials(s.name)} size={40} />
                <View style={{ flex: 1 }}>
                  <T weight="semibold" numberOfLines={1}>
                    {s.name}
                  </T>
                  <T size={12} color={c.dim} numberOfLines={1}>
                    {s.email}
                    {s.lastSignIn ? ` · signed in ${ago(s.lastSignIn)}` : ' · not signed in yet'}
                  </T>
                </View>
                <Button
                  small
                  kind="outline"
                  label="Remove"
                  onPress={() =>
                    Alert.alert(`Remove ${s.name}?`, 'They’re signed out at once and can’t open your turfs any more.', [
                      { text: 'Keep', style: 'cancel' },
                      { text: 'Remove', style: 'destructive', onPress: () => remove.mutate(s.id, { onError: (e) => Alert.alert('Couldn’t do that', e.message) }) },
                    ])
                  }
                />
              </View>
            ))}
          </Card>
        ) : (
          <T size={13} color={c.dim} align="center">
            No staff yet.
          </T>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
