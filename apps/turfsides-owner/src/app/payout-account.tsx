import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { Alert, Keyboard, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import * as api from '@/api/client';
import { usePayoutAccount, usePayoutHistory, useRemovePayoutAccount, useSetPayoutAccount } from '@/api/queries';
import {
  ApiError,
  type PayoutAccount,
  type PayoutAccountInput,
  type PayoutChange,
  type PayoutMethod,
  type PayoutSnapshot,
} from '@/api/types';
import { dhakaDateTime } from '@/lib/format';
import { PAYOUT_METHODS, payoutAccountShort } from '@/lib/payout';
import { Button, Card, ErrorNote, Field, Header, Loading, Segments, Sheet, T, goBack, KeyboardScreen } from '@/ui/kit';
import { useTheme } from '@/ui/theme';

/**
 * Where TurfSides sends the nightly payout: a bKash / Nagad / Rocket wallet or a bank account.
 * Changing where the money goes (method, number, bank, branch, routing) needs a code emailed to
 * the owner; renaming doesn't. Every change is listed under "Change history".
 */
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
  if (q.error && !q.data) {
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

  const body: PayoutAccountInput = isBank
    ? {
        method,
        accountName: name.trim(),
        accountNumber: number.trim(),
        bankName: bank.trim(),
        branch: branch.trim(),
        routing: routing.trim(),
      }
    : { method, accountName: name.trim(), accountNumber: number.trim() };
  // A new place for the money needs the emailed code (the server checks the same).
  const moves =
    !saved ||
    destination(saved.method, saved.accountNumber, saved.bankName, saved.branch, saved.routing) !==
      destination(method, number, isBank ? bank : null, isBank ? branch : null, isBank ? routing : null);

  // ── Confirm with a code emailed to the account ──
  const [confirming, setConfirming] = useState(false);
  // The code already sent stays usable when the sheet is closed and opened again (until it expires),
  // so closing it never forces a new code (the server allows one every 30 seconds).
  const [sent, setSent] = useState<(api.CodeTicket & { until: number }) | null>(null);
  const [code, setCode] = useState('');
  const closeConfirm = () => (setConfirming(false), set.reset(), start.reset(), resend.reset());
  const start = useMutation({ mutationFn: api.confirmStart, onSuccess: (r) => setSent({ ...r, until: Date.now() + r.expiresIn * 1000 }) });
  const resend = useMutation({
    mutationFn: () => api.confirmResend(sent!.ticket),
    onSuccess: (r) => (
      setSent((s) => ({ ...s!, ...r, ticket: s!.ticket, until: Date.now() + (r.expiresIn ?? s!.expiresIn) * 1000 })),
      setCode('')
    ),
  });
  const openConfirm = () => {
    if (sent && Date.now() > sent.until) {
      setSent(null);
      setCode('');
    }
    // Close the keyboard from the field above, so the sheet isn't hidden behind it.
    Keyboard.dismiss();
    setConfirming(true);
  };

  const done = (confirmed: boolean) => {
    setConfirming(false);
    setSent(null);
    setCode('');
    Alert.alert(
      'Saved',
      confirmed ? 'Payouts go to this account from tonight. We emailed you a note of the change.' : 'The name on the account is updated.',
    );
    goBack();
  };
  const save = () => {
    if (moves) return openConfirm();
    set.mutate(body, {
      onSuccess: () => done(false),
      // The server wants a code after all (e.g. the account changed on another phone).
      onError: (e) => void (e instanceof ApiError && e.field === 'code' && (set.reset(), openConfirm())),
    });
  };
  const confirmAndSave = () => set.mutate({ ...body, ticket: sent!.ticket, code }, { onSuccess: () => done(true) });

  return (
    <KeyboardScreen style={{ flex: 1, backgroundColor: c.bg }}>
      <Header title="Payout account" subtitle="Where we send your app booking money" />
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 28, gap: 12 }}
        keyboardShouldPersistTaps="handled">
        <Card tone="info" style={{ gap: 4 }}>
          <T size={13}>
            Every night at 12:00 AM, TurfSides sends what you earned from app bookings (after the TurfSides fee) to this account. We email
            you whenever it changes.
          </T>
        </Card>

        {/* One account gets the payouts; the tabs pick its type. Saving another type replaces it. */}
        {saved ? (
          <Card style={{ gap: 2 }}>
            <T size={13} color={c.dim}>
              Payouts go to
            </T>
            <T weight="semibold">{payoutAccountShort(saved)}</T>
            <T size={13} color={c.dim}>
              {saved.accountName}
            </T>
          </Card>
        ) : null}

        <Segments
          items={PAYOUT_METHODS.map((m) => ({ key: m.key, label: m.key === saved?.method ? `${m.label} ✓` : m.label }))}
          value={method}
          onChange={setMethod}
        />

        <Card style={{ gap: 12 }}>
          <Field
            label="Name on the account"
            value={name}
            onChangeText={edit('name')}
            placeholder="Full name as on the account"
            autoCapitalize="words"
            maxLength={120}
          />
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
              <Field
                label="Branch"
                value={branch}
                onChangeText={edit('branch')}
                placeholder="Savar"
                autoCapitalize="words"
                maxLength={120}
              />
              <Field
                label="Routing number (optional)"
                value={routing}
                onChangeText={edit('routing')}
                placeholder="9 digits"
                keyboardType="number-pad"
                maxLength={9}
              />
            </>
          ) : null}
          {set.error && !confirming ? (
            <T size={13} color={c.danger}>
              {set.error.message}
            </T>
          ) : null}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {/* Remove sits with the account it removes: only on the saved type's tab. */}
            {saved && saved.method === method ? (
              <Button
                kind="outline"
                label="Remove"
                style={{ flex: 1 }}
                loading={remove.isPending}
                onPress={() =>
                  Alert.alert(`Remove ${payoutAccountShort(saved)}?`, 'We hold your payouts until you add an account again.', [
                    { text: 'Keep it', style: 'cancel' },
                    { text: 'Remove', style: 'destructive', onPress: () => remove.mutate(undefined, { onSuccess: () => goBack(), onError: (e) => Alert.alert('Couldn’t remove it', e.message) }) },
                  ])
                }
              />
            ) : null}
            <Button
              label={
                !saved
                  ? 'Save payout account'
                  : saved.method === method
                    ? 'Save changes'
                    : `Switch payouts to ${PAYOUT_METHODS.find((m) => m.key === method)!.label}`
              }
              style={{ flex: 2 }}
              loading={set.isPending && !confirming}
              disabled={name.trim().length < 2 || number.trim().length < 6}
              onPress={save}
            />
          </View>
          {saved && saved.method !== method ? (
            <T size={12.5} color={c.dim}>
              Payouts go to one account. Switching replaces {payoutAccountShort(saved)}.
            </T>
          ) : null}
        </Card>

        <History />
      </ScrollView>

      <Sheet visible={confirming} onClose={closeConfirm} title="Confirm it’s you">
        {!sent ? (
          <>
            <T color={c.dim}>
              To keep your payouts safe, we’ll email a 6-digit code to your account email before changing where your money goes.
            </T>
            {start.error ? (
              <T size={13} color={c.danger}>
                {start.error.message}
              </T>
            ) : null}
            <Button label="Email me a code" loading={start.isPending} onPress={() => start.mutate()} />
          </>
        ) : (
          <>
            <T color={c.dim}>Enter the 6-digit code we sent to {sent.email}.</T>
            {sent.devCode ? <T color={c.dim}>Test code: {sent.devCode}</T> : null}
            <Field
              label="Code"
              value={code}
              onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))}
              keyboardType="number-pad"
              textContentType="oneTimeCode"
              autoComplete="one-time-code"
              autoFocus
            />
            {set.error || resend.error ? (
              <T size={13} color={c.danger}>
                {(set.error ?? resend.error)!.message}
              </T>
            ) : null}
            <Button label="Confirm and save" loading={set.isPending} disabled={code.length !== 6} onPress={confirmAndSave} />
            <Button kind="ghost" label="Send a new code" loading={resend.isPending} onPress={() => resend.mutate()} />
          </>
        )}
      </Sheet>
    </KeyboardScreen>
  );
}

/** Same rule as the server: the number without spaces or dashes (+880 → 0), and the bank details. */
function destination(method: PayoutMethod, number: string, bank: string | null, branch: string | null, routing: string | null) {
  const n = number.trim().replace(/[\s-]/g, '');
  return [method, method === 'bank' ? n : n.replace(/^\+?880/, '0'), bank?.trim() ?? '', branch?.trim() ?? '', routing?.trim() ?? ''].join(
    '|',
  );
}

const short = (a: PayoutSnapshot) =>
  `${a.method === 'bank' ? (a.bankName ?? 'Bank') : PAYOUT_METHODS.find((m) => m.key === a.method)!.label} ending ${a.last4}`;

function describe(h: PayoutChange) {
  if (h.action === 'set' && h.after) return { title: `Set to ${short(h.after)}`, sub: h.after.accountName };
  if (h.action === 'removed' && h.before) return { title: `Removed ${short(h.before)}`, sub: 'Payouts held until a new account is added' };
  const b = h.before!;
  const a = h.after!;
  const sameDestination = b.method === a.method && b.last4 === a.last4 && b.bankName === a.bankName && b.branch === a.branch;
  if (sameDestination) return { title: `Name changed to ${a.accountName}`, sub: `Was ${b.accountName}` };
  return { title: `Changed to ${short(a)}`, sub: `Was ${short(b)}` };
}

/** Every set, change and removal: when, from which phone, and whether a code confirmed it. */
function History() {
  const { c } = useTheme();
  const q = usePayoutHistory();
  const items = q.data?.items ?? [];
  if (!items.length) return null;
  return (
    <View style={{ gap: 8, marginTop: 8 }}>
      <T size={16} weight="semibold">
        Change history
      </T>
      <Card style={{ gap: 14 }}>
        {items.map((h) => {
          const d = describe(h);
          return (
            <View key={h.id} style={{ gap: 2 }}>
              <T weight="semibold">{d.title}</T>
              <T size={13} color={c.dim}>
                {d.sub}
              </T>
              <T size={12.5} color={c.dim}>
                {[dhakaDateTime(h.at), h.device, h.confirmed ? 'Confirmed with email code' : null].filter(Boolean).join(' · ')}
              </T>
            </View>
          );
        })}
      </Card>
    </View>
  );
}
