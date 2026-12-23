import { UserPlus } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, RefreshControl, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAddStaff, useRemoveStaff, useSetStaffAccess, useStaff } from '@/api/queries';
import type { StaffMember } from '@/api/types';
import { ago, initials } from '@/lib/format';
import { Avatar, Button, Card, ErrorNote, Field, Header, Loading, T, KeyboardScreen } from '@/ui/kit';
import { Switch } from '@/ui/switch';
import { useTheme } from '@/ui/theme';
import { usePullToRefresh } from '@/lib/use-pull-to-refresh';

/**
 * Staff: people who sign in to TurfSides Partner with their own email to work on the owner's turfs.
 * They scan tickets, check players in, add walk-ins and see bookings. With "Full access" they can do
 * everything the owner can, except change the payout account or the staff list.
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
  const [full, setFull] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    setError(null);
    add.mutate(
      { name: name.trim(), email: email.trim(), access: full ? 'full' : 'staff' },
      {
        onSuccess: (s) => {
          setName('');
          setEmail('');
          setFull(false);
          Alert.alert('Staff added', `We emailed ${s.email}. They install TurfSides Partner and sign in with that email.`);
        },
        onError: (e) => setError((e as Error).message),
      },
    );
  };

  return (
    <KeyboardScreen style={{ flex: 1, backgroundColor: c.bg }}>
      <Header title="Staff" subtitle="People who help run your turfs" />
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 24, gap: 12 }}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />}
      >
        <Card style={{ gap: 6 }}>
          <T weight="semibold">What staff can do</T>
          <T size={13} color={c.dim}>
            Scan tickets, check players in, add walk-ins, take payments and see bookings.
          </T>
          <T weight="semibold" style={{ marginTop: 6 }}>
            With full access
          </T>
          <T size={13} color={c.dim}>
            Everything you can do, including earnings, prices and cancelling bookings. Only you can change the payout account or your staff.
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
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ flex: 1 }}>
              <T weight="medium">Full access</T>
              <T size={12} color={c.dim}>
                Earnings, prices, cancelling and settings too.
              </T>
            </View>
            <Switch value={full} onValueChange={setFull} accessibilityLabel="Full access" />
          </View>
          <Button
            label="Add staff"
            icon={(fg) => <UserPlus size={17} color={fg} />}
            loading={add.isPending}
            disabled={name.trim().length < 2 || !email.includes('@')}
            onPress={submit}
          />
        </Card>

        {list.isPending ? (
          <Loading />
        ) : list.error && !list.data ? (
          <ErrorNote error={list.error} onRetry={() => void list.refetch()} />
        ) : list.data?.length ? (
          <Card style={{ gap: 14 }}>
            <T size={16} weight="semibold">
              Your staff
            </T>
            {list.data.map((s) => (
              <View key={s.id} style={{ gap: 10 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                  <Avatar text={initials(s.name)} size={40} />
                  <View style={{ flex: 1 }}>
                    <T weight="semibold" numberOfLines={1}>
                      {s.name}
                    </T>
                    <T size={12} color={c.dim} numberOfLines={1}>
                      {s.email}
                    </T>
                    <T size={12} color={c.dim} numberOfLines={1}>
                      {s.lastSignIn ? `Signed in ${ago(s.lastSignIn)}` : 'Not signed in yet'}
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
                <AccessRow s={s} />
              </View>
            ))}
          </Card>
        ) : (
          <T size={13} color={c.dim} align="center">
            No staff yet.
          </T>
        )}
      </ScrollView>
    </KeyboardScreen>
  );
}

/** Full access on or off for one person. Turning it on asks first: it opens money and prices. */
function AccessRow({ s }: { s: StaffMember }) {
  const { c } = useTheme();
  const set = useSetStaffAccess();
  // While saving, show what was asked for; if it fails the switch goes back.
  const on = (set.isPending ? set.variables.access : s.access) === 'full';
  const save = (access: StaffMember['access']) => set.mutate({ id: s.id, access }, { onError: (e) => Alert.alert('Couldn’t do that', e.message) });
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 52 }}>
      <T size={13} color={c.dim} style={{ flex: 1 }}>
        Full access
      </T>
      <Switch
        value={on}
        disabled={set.isPending}
        accessibilityLabel={`Full access for ${s.name}`}
        onValueChange={(v) =>
          v
            ? Alert.alert(`Give ${s.name} full access?`, 'They can see your earnings, change prices and cancel bookings. They can’t change your payout account or staff.', [
                { text: 'Not now', style: 'cancel' },
                { text: 'Give access', onPress: () => save('full') },
              ])
            : save('staff')
        }
      />
    </View>
  );
}
