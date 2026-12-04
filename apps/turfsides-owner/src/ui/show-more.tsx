import { Button } from '@/ui/kit';

/** "Show more" under a paged list (an infinite query), while there are more pages. */
export function ShowMore({ q }: { q: { hasNextPage: boolean; isFetchingNextPage: boolean; fetchNextPage: () => unknown } }) {
  if (!q.hasNextPage) return null;
  return (
    <Button
      small
      kind="outline"
      label="Show more"
      loading={q.isFetchingNextPage}
      onPress={() => void q.fetchNextPage()}
      style={{ alignSelf: 'center' }}
    />
  );
}
