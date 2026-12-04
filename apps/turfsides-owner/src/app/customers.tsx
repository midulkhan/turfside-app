import { router } from 'expo-router';
import { Search, X } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { FlatList, Pressable, RefreshControl, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useCustomers } from '@/api/queries';
import type { CustomerFilter, CustomerSummary } from '@/api/types';
import { useVenue } from '@/api/venue';
import { CUSTOMER_TAGS } from '@/lib/customers';
import { initials, relDay, taka } from '@/lib/format';
import { Avatar, Badge, Empty, ErrorNote, Header, Loading, Segments, T } from '@/ui/kit';
import { font, useTheme } from '@/ui/theme';

type Sort = NonNullable<CustomerFilter['sort']>;
const SORTS: { key: Sort; label: string }[] = [
  { key: 'recent', label: 'Recent' },
  { key: 'bookings', label: 'Most booked' },
  { key: 'spent', label: 'Top spend' },
];

/** Customers: everyone who booked your turfs, in the app or at the counter, one per phone number. */
export default function Customers() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { filterId } = useVenue();
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<Sort>('recent');
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(t);
  }, [text]);
  const list = useCustomers({ venueId: filterId, q: q || undefined, sort, limit: 100 });

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Header
        title="Customers"
        subtitle={list.data ? `${list.data.total} ${list.data.total === 1 ? 'person' : 'people'} booked your turfs` : undefined}
      />
      <View style={{ paddingHorizontal: 16, gap: 10, paddingBottom: 10 }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            minHeight: 46,
            borderRadius: 14,
            borderWidth: 1,
            borderColor: c.line,
            backgroundColor: c.card,
            paddingHorizontal: 12,
          }}>
          <Search size={18} color={c.dim} />
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder="Name or phone"
            placeholderTextColor={c.dim}
            autoCorrect={false}
            style={{ flex: 1, color: c.text, fontFamily: font.regular, fontSize: 15, paddingVertical: 10 }}
          />
          {text ? (
            <Pressable accessibilityLabel="Clear" onPress={() => setText('')} hitSlop={10}>
              <X size={18} color={c.dim} />
            </Pressable>
          ) : null}
        </View>
        <Segments items={SORTS} value={sort} onChange={setSort} />
      </View>
      {list.isLoading ? (
        <Loading />
      ) : list.error ? (
        <View style={{ padding: 16 }}>
          <ErrorNote error={list.error} onRetry={() => void list.refetch()} />
        </View>
      ) : (
        <FlatList
          data={list.data?.items ?? []}
          keyExtractor={(x) => x.key}
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 24, gap: 8 }}
          refreshControl={<RefreshControl refreshing={list.isRefetching} onRefresh={() => void list.refetch()} />}
          renderItem={({ item }) => <CustomerRow x={item} />}
          ListEmptyComponent={
            <Empty
              title={q ? 'No one found' : 'No customers yet'}
              body={q ? 'Try another name or number.' : 'Everyone who books your turfs shows here.'}
            />
          }
        />
      )}
    </View>
  );
}

function CustomerRow({ x }: { x: CustomerSummary }) {
  const { c } = useTheme();
  const tag = x.tag ? CUSTOMER_TAGS[x.tag] : null;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push({ pathname: '/customer/[key]', params: { key: x.key } })}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        padding: 12,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: c.line,
        backgroundColor: pressed ? c.line : c.card,
      })}>
      <Avatar text={initials(x.name)} size={42} tone={x.tag === 'blocked' ? 'orange' : x.bookings >= 3 ? 'lime' : 'neutral'} />
      <View style={{ flex: 1, gap: 2 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <T weight="semibold" numberOfLines={1} style={{ flexShrink: 1 }}>
            {x.name}
          </T>
          {tag ? <Badge label={tag.label} tone={tag.tone} /> : null}
        </View>
        <T size={12} color={c.dim} numberOfLines={1}>
          {x.bookings} booking{x.bookings === 1 ? '' : 's'}
          {x.lastDay ? ` · last ${relDay(x.lastDay)}` : x.cancelled ? ' · cancelled' : ''}
          {x.app ? ' · app' : ''}
        </T>
      </View>
      <T weight="semibold" tabular>
        {taka(x.spent)}
      </T>
    </Pressable>
  );
}
