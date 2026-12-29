import { router, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { FormScroll, GamesGate } from '@/components/games/host';
import { HostOpen } from '@/components/games/host-open';
import { ScreenHeader } from '@/components/ui/headers';
import { StickyHeader, useScrolled } from '@/components/ui/sticky-header';
import { toast } from '@/components/ui/toast';
import { createStyles } from '@/theme/styles';
import { colors, space } from '@/theme/tokens';

/** "Open a challenge" from a turf page: the same form as Games ▸ Host, with that turf already picked. */
export default function NewChallenge() {
  const { turf } = useLocalSearchParams<{ turf?: string }>();
  const insets = useSafeAreaInsets();
  const scrolled = useScrolled();
  return (
    <View style={styles.root}>
      <StickyHeader progress={scrolled.progress}>
        <ScreenHeader title="Open a challenge" />
      </StickyHeader>
      <FormScroll bottom={insets.bottom + space[8]} onScroll={scrolled.onScroll}>
        <GamesGate title="Sign in to host a game" text="Ask for an opponent without a booking: pick a day, a time and a turf. Teams challenge you, and you choose who you play.">
          <HostOpen
            turfId={turf}
            onOpened={(c) => {
              toast('Your request is open. Teams can challenge you now.');
              router.replace({ pathname: '/challenge/[id]', params: { id: c.id } });
            }}
          />
        </GamesGate>
      </FormScroll>
    </View>
  );
}

const styles = createStyles(() => ({ root: { flex: 1, backgroundColor: colors.bg } }));
