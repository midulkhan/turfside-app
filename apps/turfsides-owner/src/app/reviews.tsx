import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useReviews } from '@/api/queries';
import { useVenue } from '@/api/venue';
import { dhakaDateTime } from '@/lib/format';
import { Card, Empty, ErrorNote, Header, Loading, T } from '@/ui/kit';
import { TurfPicker } from '@/ui/parts';
import { useTheme } from '@/ui/theme';

export default function Reviews() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { filterId, venues, selected } = useVenue();
  const q = useReviews(filterId);
  const dist = q.data?.distribution ?? [];
  const count = dist.reduce((n, d) => n + d.count, 0);
  const avg = count ? dist.reduce((n, d) => n + d.rating * d.count, 0) / count : 0;
  const max = Math.max(1, ...dist.map((d) => d.count));

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Header title="Reviews" subtitle="Only players who booked and played can review." />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 24, gap: 10 }}>
        {venues.length > 1 ? <TurfPicker /> : null}
        {q.isPending ? (
          <Loading />
        ) : q.error ? (
          <ErrorNote error={q.error} onRetry={() => void q.refetch()} />
        ) : (
          <>
            <Card style={{ flexDirection: 'row', gap: 16, alignItems: 'center' }}>
              <View style={{ alignItems: 'center', width: 80 }}>
                <T size={32} weight="bold">
                  {count ? avg.toFixed(1) : '–'}
                </T>
                <T size={12} color={c.dim}>
                  {count} review{count === 1 ? '' : 's'}
                </T>
              </View>
              <View style={{ flex: 1, gap: 4 }}>
                {[5, 4, 3, 2, 1].map((r) => {
                  const n = dist.find((d) => d.rating === r)?.count ?? 0;
                  return (
                    <View key={r} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <T size={12} color={c.dim} style={{ width: 10 }}>
                        {String(r)}
                      </T>
                      <View style={{ flex: 1, height: 8, borderRadius: 4, backgroundColor: c.chip, overflow: 'hidden' }}>
                        <View style={{ width: `${(n / max) * 100}%`, height: '100%', backgroundColor: c.barOn }} />
                      </View>
                    </View>
                  );
                })}
              </View>
            </Card>
            {q.data?.items.length ? (
              q.data.items.map((r) => (
                <Card key={r.id} style={{ gap: 4 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <T weight="semibold">{r.author}</T>
                    <T color={c.limeText}>{'★'.repeat(r.rating)}</T>
                  </View>
                  <T size={12} color={c.dim}>
                    {dhakaDateTime(r.createdAt)}
                    {selected === 'all' && venues.length > 1 ? ` · ${r.venue.name}` : ''}
                  </T>
                  {r.body ? <T style={{ marginTop: 4 }}>{r.body}</T> : null}
                </Card>
              ))
            ) : (
              <Empty title="No reviews yet" />
            )}
          </>
        )}
      </ScrollView>
    </View>
  );
}
