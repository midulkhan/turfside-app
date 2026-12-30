import { View } from 'react-native';

import { SportIcon } from '@/components/icons/sport-icon';
import { Text } from '@/components/ui/text';
import type { Sport } from '@/features/api/types';
import { SPORT_LABEL, sportsOf } from '@/lib/sports';
import { colors, radius } from '@/theme/tokens';
import { createStyles } from '@/theme/styles';

/**
 * What you can play at a turf, as quiet capsules with an icon each; many sports wrap.
 * On a card they are barely darker than it; `onPage`: white, like the cards on the page.
 */
export function SportTags({ venue, onPage }: { venue: { sports?: Sport[] }; onPage?: boolean }) {
  return (
    <View style={styles.row}>
      {sportsOf(venue).map((sport) => (
        <View key={sport} style={[styles.tag, onPage && styles.tagOnPage]}>
          <SportIcon sport={sport} size={14} color={colors.text} />
          <Text variant="label" style={styles.text}>
            {SPORT_LABEL[sport]}
          </Text>
        </View>
      ))}
    </View>
  );
}

const styles = createStyles(() => ({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  tag: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 28, paddingLeft: 9, paddingRight: 11, borderRadius: radius.pill, backgroundColor: colors.bg },
  tagOnPage: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  text: { fontSize: 12.5, lineHeight: 16 },
}));
