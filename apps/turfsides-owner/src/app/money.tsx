import { useLocalSearchParams } from 'expo-router';
import { ChevronLeft, ChevronRight, Plus, Trash2 } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAddExpense, useDeleteExpense, useExpenses, useRole, useSummary } from '@/api/queries';
import { EXPENSE_CATEGORIES, type ExpenseCategory, type MoneySummary } from '@/api/types';
import { useVenue } from '@/api/venue';
import { addDays, monthTitle, rangeLabel, relDay, shortDay, taka, todayDhaka, weekStart } from '@/lib/format';
import { Button, Card, Empty, ErrorNote, Field, Header, Loading, Segments, Sheet, T } from '@/ui/kit';
import { TurfPicker } from '@/ui/parts';
import { useTheme } from '@/ui/theme';

/**
 * Daily summary & expenses: what came in, what's still owed, what was spent and what's left,
 * for a day, a week or a month. Staff can only note an expense.
 */
type Period = 'day' | 'week' | 'month';
const CATEGORY_LABEL: Record<ExpenseCategory, string> = {
  electricity: 'Electricity',
  staff: 'Staff',
  maintenance: 'Repairs',
  rent: 'Rent',
  equipment: 'Equipment',
  refreshments: 'Water & snacks',
  other: 'Other',
};

function rangeFor(p: Period, offset: number, today: string) {
  if (p === 'day') {
    const d = addDays(today, offset);
    return { from: d, to: d, label: relDay(d, today) };
  }
  if (p === 'week') {
    const from = addDays(weekStart(today), offset * 7);
    return { from, to: addDays(from, 6), label: rangeLabel(from, addDays(from, 6)) };
  }
  const [y, m] = today.split('-').map(Number) as [number, number];
  const first = new Date(Date.UTC(y, m - 1 + offset, 1));
  const from = first.toISOString().slice(0, 10);
  const to = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
  return { from, to, label: monthTitle(from) };
}

export default function Money() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const staff = useRole().data?.role === 'staff';
  const { filterId, venues } = useVenue();
  const today = todayDhaka();
  const [period, setPeriod] = useState<Period>('day');
  const [offset, setOffset] = useState(0);
  // From the floating +: open straight on a new expense.
  const { add } = useLocalSearchParams<{ add?: string }>();
  const [adding, setAdding] = useState(add === '1');
  const r = rangeFor(period, offset, today);
  const sum = useSummary(filterId, r.from, r.to, !staff);
  const list = useExpenses(filterId, r.from, r.to, !staff);
  const del = useDeleteExpense();
  // A new expense goes on the day being looked at, or today (or the range's last day) for a week or month.
  const addDay = period === 'day' ? r.from : today >= r.from && today <= r.to ? today : r.to;

  if (staff) {
    return (
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        <Header title="Add an expense" subtitle="Only the owner sees the totals" />
        <View style={{ paddingHorizontal: 16, gap: 12 }}>
          <Card style={{ gap: 12 }}>
            <AddExpenseForm day={today} onDone={() => Alert.alert('Saved', 'The owner will see it in the daily summary.')} />
          </Card>
        </View>
      </View>
    );
  }

  const s = sum.data?.from === r.from && sum.data.to === r.to ? sum.data : undefined;
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Header title="Daily summary" subtitle="Money in, money spent" />
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 24, gap: 12 }}
        refreshControl={<RefreshControl refreshing={sum.isRefetching} onRefresh={() => (void sum.refetch(), void list.refetch())} />}>
        {venues.length > 1 ? (
          <View style={{ flexDirection: 'row' }}>
            <TurfPicker />
          </View>
        ) : null}
        <Segments
          items={[
            { key: 'day', label: 'Day' },
            { key: 'week', label: 'Week' },
            { key: 'month', label: 'Month' },
          ]}
          value={period}
          onChange={(p) => (setPeriod(p), setOffset(0))}
        />
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Arrow dir="left" onPress={() => setOffset((o) => o - 1)} />
          <T weight="semibold">{r.label}</T>
          <Arrow dir="right" disabled={offset >= 0} onPress={() => setOffset((o) => Math.min(0, o + 1))} />
        </View>

        {sum.error ? (
          <ErrorNote error={sum.error} onRetry={() => void sum.refetch()} />
        ) : !s ? (
          <Loading />
        ) : (
          <SummaryCards s={s} period={period} />
        )}

        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 }}>
          <T size={16} weight="semibold">
            Expenses
          </T>
          <Button small label="Add expense" icon={(fg) => <Plus size={16} color={fg} />} onPress={() => setAdding(true)} />
        </View>
        {list.isPending ? (
          <Loading />
        ) : list.error ? (
          <ErrorNote error={list.error} onRetry={() => void list.refetch()} />
        ) : list.data.items.length ? (
          <Card style={{ gap: 14 }}>
            {list.data.items.map((e) => (
              <View key={e.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={{ flex: 1 }}>
                  <T weight="semibold">
                    {CATEGORY_LABEL[e.category]}
                    {e.note ? <T color={c.dim}> · {e.note}</T> : null}
                  </T>
                  <T size={12.5} color={c.dim}>
                    {[
                      period === 'day' ? null : shortDay(e.day),
                      venues.length > 1 ? (e.venueName ?? 'All turfs') : null,
                      e.addedBy ? `by ${e.addedBy}` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'Today'}
                  </T>
                </View>
                <T weight="semibold" tabular>
                  {taka(e.amount)}
                </T>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Delete ${CATEGORY_LABEL[e.category]} ${taka(e.amount)}`}
                  hitSlop={8}
                  onPress={() =>
                    Alert.alert('Delete this expense?', `${CATEGORY_LABEL[e.category]} · ${taka(e.amount)}`, [
                      { text: 'Keep', style: 'cancel' },
                      { text: 'Delete', style: 'destructive', onPress: () => del.mutate(e.id) },
                    ])
                  }>
                  <Trash2 size={17} color={c.dim} />
                </Pressable>
              </View>
            ))}
          </Card>
        ) : (
          <Empty title="No expenses" body="Note electricity, staff, repairs or water to see what's left after costs." />
        )}
      </ScrollView>

      <Sheet visible={adding} onClose={() => setAdding(false)} title={`Add an expense · ${relDay(addDay, today)}`}>
        <AddExpenseForm day={addDay} venueId={filterId} onDone={() => setAdding(false)} />
      </Sheet>
    </View>
  );
}

function SummaryCards({ s, period }: { s: MoneySummary; period: Period }) {
  const { c } = useTheme();
  const n = s.bookings.app + s.bookings.walkin;
  return (
    <>
      <Card tone={s.net >= 0 ? 'lime' : 'orange'} style={{ gap: 4 }}>
        <T size={13} color={c.dim}>
          Left after expenses
        </T>
        <T size={28} weight="bold" tabular>
          {s.net < 0 ? `−${taka(-s.net)}` : taka(s.net)}
        </T>
        <T size={13} color={c.dim}>
          {taka(s.income)} in · {taka(s.expenses)} spent
        </T>
      </Card>
      <Card style={{ gap: 12 }}>
        <Line
          label="Bookings"
          value={String(n)}
          sub={`${s.bookings.app} in the app · ${s.bookings.walkin} walk-in · ${fmtHours(s.bookings.hours)}`}
        />
        {s.bookings.cancelled ? <Line label="Cancelled" value={String(s.bookings.cancelled)} /> : null}
        <Line label="App bookings" value={taka(s.app.youGet)} sub={`${taka(s.app.price)} price − ${taka(s.app.fee)} TurfSides fee`} />
        {s.app.dueAtTurf ? (
          <Line
            label="App players pay at the turf"
            value={taka(s.app.dueAtTurf)}
            sub="Part-paid bookings not checked in yet"
            tone="warning"
          />
        ) : null}
        <Line label="Walk-ins taken" value={taka(s.walkin.taken)} sub={s.walkin.price ? `of ${taka(s.walkin.price)}` : undefined} />
        {s.walkin.due ? <Line label="Walk-ins still owe" value={taka(s.walkin.due)} tone="warning" /> : null}
        <Line
          label="Expenses"
          value={s.expenses ? `−${taka(s.expenses)}` : taka(0)}
          sub={s.byCategory.map((b) => `${CATEGORY_LABEL[b.category]} ${taka(b.amount)}`).join(' · ') || undefined}
        />
      </Card>
      {period !== 'day' ? (
        <Card style={{ gap: 10 }}>
          <View style={{ flexDirection: 'row' }}>
            <T size={12.5} color={c.dim} style={{ flex: 1 }}>
              Day
            </T>
            <T size={12.5} color={c.dim} style={{ width: 78, textAlign: 'right' }}>
              In
            </T>
            <T size={12.5} color={c.dim} style={{ width: 78, textAlign: 'right' }}>
              Spent
            </T>
            <T size={12.5} color={c.dim} style={{ width: 84, textAlign: 'right' }}>
              Left
            </T>
          </View>
          {s.days.map((d) => (
            <View key={d.day} style={{ flexDirection: 'row' }}>
              <T size={13.5} style={{ flex: 1 }}>
                {shortDay(d.day)}
              </T>
              <T size={13.5} tabular style={{ width: 78, textAlign: 'right' }}>
                {d.income ? taka(d.income) : '–'}
              </T>
              <T size={13.5} tabular color={c.dim} style={{ width: 78, textAlign: 'right' }}>
                {d.expenses ? taka(d.expenses) : '–'}
              </T>
              <T size={13.5} weight="semibold" tabular color={d.net < 0 ? c.danger : c.text} style={{ width: 84, textAlign: 'right' }}>
                {d.net < 0 ? `−${taka(-d.net)}` : d.net ? taka(d.net) : '–'}
              </T>
            </View>
          ))}
        </Card>
      ) : null}
    </>
  );
}

const fmtHours = (h: number) => `${Number.isInteger(h) ? h : h.toFixed(1)} h`;

function Line({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'warning' }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
      <View style={{ flex: 1 }}>
        <T color={tone === 'warning' ? c.warning : c.text}>{label}</T>
        {sub ? (
          <T size={12.5} color={c.dim}>
            {sub}
          </T>
        ) : null}
      </View>
      <T weight="semibold" tabular color={tone === 'warning' ? c.warning : c.text}>
        {value}
      </T>
    </View>
  );
}

function AddExpenseForm({ day, venueId, onDone }: { day: string; venueId?: string; onDone: () => void }) {
  const { c } = useTheme();
  const add = useAddExpense();
  const [category, setCategory] = useState<ExpenseCategory>('electricity');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const n = Number(amount);
  const save = () =>
    add.mutate(
      { day, venueId: venueId ?? null, category, amount: n, note: note.trim() || null },
      {
        onSuccess: () => {
          setAmount('');
          setNote('');
          onDone();
        },
      },
    );
  return (
    <View style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {EXPENSE_CATEGORIES.map((k) => (
          <Button key={k} small kind={k === category ? 'primary' : 'outline'} label={CATEGORY_LABEL[k]} onPress={() => setCategory(k)} />
        ))}
      </View>
      <Field
        label="Amount (৳)"
        value={amount}
        onChangeText={(t) => setAmount(t.replace(/[^0-9.]/g, ''))}
        keyboardType="decimal-pad"
        placeholder="500"
        maxLength={9}
      />
      <Field label="Note (optional)" value={note} onChangeText={setNote} placeholder="Floodlight bulbs" maxLength={200} />
      {add.error ? (
        <T size={13} color={c.danger}>
          {add.error.message}
        </T>
      ) : null}
      <Button label="Save expense" loading={add.isPending} disabled={!(n > 0)} onPress={save} />
    </View>
  );
}

function Arrow({ dir, onPress, disabled }: { dir: 'left' | 'right'; onPress: () => void; disabled?: boolean }) {
  const { c } = useTheme();
  const Icon = dir === 'left' ? ChevronLeft : ChevronRight;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={dir === 'left' ? 'Earlier' : 'Later'}
      disabled={disabled}
      onPress={onPress}
      style={{
        width: 40,
        height: 40,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: c.line,
        backgroundColor: c.card,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: disabled ? 0.35 : 1,
      }}>
      <Icon size={18} color={c.text} />
    </Pressable>
  );
}
