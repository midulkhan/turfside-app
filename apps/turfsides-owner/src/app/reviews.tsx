import { useState } from 'react';
import { KeyboardAvoidingView, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useIsStaff, useReplyToReview, useReviews } from '@/api/queries';
import { ShowMore } from '@/ui/show-more';
import type { Review } from '@/api/types';
import { useVenue } from '@/api/venue';
import { dhakaDateTime } from '@/lib/format';
import { Button, Card, Empty, ErrorNote, Field, Header, Loading, T } from '@/ui/kit';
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
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg }} behavior="padding">
      <Header title="Reviews" subtitle="Only players who booked and played can review." />
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 24, gap: 10 }}
        keyboardShouldPersistTaps="handled">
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
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                    <T weight="semibold" numberOfLines={1} style={{ flexShrink: 1 }}>
                      {r.author}
                    </T>
                    <T color={c.limeText}>{'★'.repeat(r.rating)}</T>
                  </View>
                  <T size={12} color={c.dim}>
                    {dhakaDateTime(r.createdAt)}
                    {selected === 'all' && venues.length > 1 ? ` · ${r.venue.name}` : ''}
                  </T>
                  {r.body ? <T style={{ marginTop: 4 }}>{r.body}</T> : null}
                  <Reply r={r} />
                </Card>
              )).concat(<ShowMore key="more" q={q} />)
            ) : (
              <Empty title="No reviews yet" />
            )}
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

/** The turf's public reply under a review: shown to players in the app. Owners write it; staff only read it. */
function Reply({ r }: { r: Review }) {
  const { c } = useTheme();
  const staff = useIsStaff();
  const save = useReplyToReview();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const start = () => {
    setText(r.reply?.text ?? '');
    setEditing(true);
  };
  const send = (t: string) => save.mutate({ id: r.id, text: t }, { onSuccess: () => setEditing(false) });

  if (editing) {
    return (
      <View style={{ gap: 8, marginTop: 8 }}>
        <Field
          label="Your reply (players see it under the review)"
          value={text}
          onChangeText={setText}
          placeholder={
            r.rating >= 4
              ? 'Thanks for playing with us! See you again soon.'
              : 'Sorry about that. We’ve fixed it, and we’d love to have you back.'
          }
          multiline
          maxLength={1000}
          autoFocus
          error={save.error?.message}
        />
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Button small kind="outline" label="Cancel" style={{ flex: 1 }} onPress={() => setEditing(false)} />
          {r.reply ? (
            <Button
              small
              kind="ghost"
              label="Remove"
              style={{ flex: 1 }}
              loading={save.isPending && !text.trim()}
              onPress={() => send('')}
            />
          ) : null}
          <Button
            small
            label="Post reply"
            style={{ flex: 1 }}
            disabled={!text.trim()}
            loading={save.isPending && !!text.trim()}
            onPress={() => send(text.trim())}
          />
        </View>
      </View>
    );
  }
  if (r.reply) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Edit your reply"
        disabled={staff}
        onPress={start}
        style={{ marginTop: 8, paddingLeft: 12, borderLeftWidth: 2, borderLeftColor: c.limeLine, gap: 2 }}>
        <T size={12} color={c.dim}>
          Your reply{staff ? '' : ' · tap to edit'}
        </T>
        <T size={14}>{r.reply.text}</T>
      </Pressable>
    );
  }
  return staff ? null : (
    <View style={{ marginTop: 6, alignItems: 'flex-start' }}>
      <Button small kind="ghost" label="Reply" onPress={start} />
    </View>
  );
}
