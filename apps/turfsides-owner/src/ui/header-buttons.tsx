import { router } from 'expo-router';
import { Bell, Search } from 'lucide-react-native';
import { Pressable, View } from 'react-native';

import { useInbox } from '@/api/queries';
import { useTheme } from '@/ui/theme';

/** Bell with an orange dot when something is unread. */
export function BellButton({ onDark }: { onDark?: boolean }) {
  const { c } = useTheme();
  const unread = useInbox().data?.unread ?? 0;
  const bg = onDark ? c.heroRaised : c.card;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={unread ? `Notifications, ${unread} new` : 'Notifications'}
      onPress={() => router.push('/notifications')}
      style={{ width: 40, height: 40, borderRadius: 20, borderWidth: onDark ? 0 : 1, borderColor: c.line, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}
    >
      <Bell size={20} color={onDark ? '#ffffff' : c.text} strokeWidth={2} />
      {unread ? <View style={{ position: 'absolute', top: 8, right: 9, width: 9, height: 9, borderRadius: 5, backgroundColor: c.orangeDot, borderWidth: 2, borderColor: bg }} /> : null}
    </Pressable>
  );
}

/** Opens search (the website's "Search bookings, turfs…"). */
export function SearchButton({ onDark }: { onDark?: boolean }) {
  const { c } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Search bookings, turfs and tournaments"
      onPress={() => router.push('/search')}
      style={{ width: 40, height: 40, borderRadius: 20, borderWidth: onDark ? 0 : 1, borderColor: c.line, backgroundColor: onDark ? c.heroRaised : c.card, alignItems: 'center', justifyContent: 'center' }}
    >
      <Search size={19} color={onDark ? '#ffffff' : c.text} strokeWidth={2} />
    </Pressable>
  );
}
