import { useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { usePayoutAccount, useRemovePayoutAccount, useSetPayoutAccount } from '@/api/queries';
import type { PayoutAccount, PayoutMethod } from '@/api/types';
import { PAYOUT_METHODS } from '@/lib/payout';
import { Button, Card, ErrorNote, Field, Header, Loading, Segments, T, goBack } from '@/ui/kit';
import { useTheme } from '@/ui/theme';

/** Where TurfSides sends the nightly payout: a bKash / Nagad / Rocket wallet or a bank account. */
export default function PayoutAccountScreen() {
  const { c } = useTheme();
  const q = usePayoutAccount();
  if (q.isPending) {
    return (
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        <Header title="Payout account" />
        <Loading />
      </View>
    );
  }
  if (q.error) {
    return (
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        <Header title="Payout account" />
        <View style={{ padding: 16 }}>
          <ErrorNote error={q.error} onRetry={() => void q.refetch()} />
        </View>
      </View>
    );
  }
  // Keyed so the form starts from what's saved.
  return <Form key={q.data.account?.updatedAt ?? 'new'} saved={q.data.account} />;
}

type Draft = { name: string; number: string; bank: string; branch: string; routing: string };
const EMPTY: Draft = { name: '', number: '', bank: '', branch: '', routing: '' };

function Form({ saved }: { saved: PayoutAccount | null }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const set = useSetPayoutAccount();
  const remove = useRemovePayoutAccount();
  const [method, setMethod] = useState<PayoutMethod>(saved?.method ?? 'bkash');
  // Each method keeps its own fields: only the saved one starts filled in, so a bKash number never
  // shows under Bank (or Nagad, Rocket) unless the owner types it there.
  const [drafts, setDrafts] = useState<Partial<Record<PayoutMethod, Draft>>>(() =>
    saved
      ? {
          [saved.method]: {
            name: saved.accountName ?? '',
            number: saved.accountNumber ?? '',
            bank: saved.bankName ?? '',
            branch: saved.branch ?? '',
            routing: saved.routing ?? '',
          },
        }
      : {},
  );
  const { name, number, bank, branch, routing } = drafts[method] ?? EMPTY;
  const edit = (k: keyof Draft) => (v: string) => setDrafts((d) => ({ ...d, [method]: { ...(d[method] ?? EMPTY), [k]: v } }));
  const isBank = method === 'bank';

  const save = () => {
    const body = isBank
      ? { method, accountName: name.trim(), accountNumber: number.trim(), bankName: bank.trim(), branch: branch.trim(), routing: routing.trim() }
      : { method, accountName: name.trim(), accountNumber: number.trim() };
    const go = () =>
      set.mutate(body, {
        onSuccess: () => {
          Alert.alert('Saved', 'Payouts go to this account from tonight. We emailed you a note of the change.');
          goBack();
        },
      });
    if (saved && (saved.method !== method || saved.accountNumber !== number.replace(/[\s-]/g, '')))
      Alert.alert('Change payout account?', 'From tonight, your payouts go to the new account.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Change', onPress: go },
      ]);
    else go();
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Header title="Payout account" subtitle="Where we send your app booking money" />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 28, gap: 12 }} keyboardShouldPersistTaps="handled">
        <Card tone="info" style={{ gap: 4 }}>
          <T size={13}>
            Every night at 12:00 AM, TurfSides sends what you earned from app bookings (after the TurfSides fee) to this account. We email you whenever it changes.
          </T>
        </Card>

        <Segments items={PAYOUT_METHODS.map((m) => ({ key: m.key, label: m.label }))} value={method} onChange={setMethod} />

        <Card style={{ gap: 12 }}>
          <Field label="Name on the account" value={name} onChangeText={edit('name')} placeholder="Full name as on the account" autoCapitalize="words" maxLength={120} />
          <Field
            label={isBank ? 'Account number' : `${PAYOUT_METHODS.find((m) => m.key === method)!.label} number`}
            value={number}
            onChangeText={edit('number')}
            placeholder={isBank ? '1234567890123' : '01711000000'}
            keyboardType="number-pad"
            maxLength={isBank ? 24 : 16}
            hint={isBank ? undefined : 'A personal or merchant wallet in your name.'}
          />
          {isBank ? (
            <>
              <Field label="Bank" value={bank} onChangeText={edit('bank')} placeholder="BRAC Bank" autoCapitalize="words" maxLength={120} />
              <Field label="Branch" value={branch} onChangeText={edit('branch')} placeholder="Savar" autoCapitalize="words" maxLength={120} />
              <Field label="Routing number (optional)" value={routing} onChangeText={edit('routing')} placeholder="9 digits" keyboardType="number-pad" maxLength={9} />
            </>
          ) : null}
          {set.error ? (
            <T size={13} color={c.danger}>
              {set.error.message}
            </T>
          ) : null}
          <Button label={saved ? 'Save changes' : 'Save payout account'} loading={set.isPending} disabled={name.trim().length < 2 || number.trim().length < 6} onPress={save} />
        </Card>

        {saved ? (
          <Button
            kind="ghost"
            label="Remove payout account"
            loading={remove.isPending}
            onPress={() =>
              Alert.alert('Remove payout account?', 'We hold your payouts until you add an account again.', [
                { text: 'Keep it', style: 'cancel' },
                { text: 'Remove', style: 'destructive', onPress: () => remove.mutate(undefined, { onSuccess: () => goBack() }) },
              ])
            }
          />
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
