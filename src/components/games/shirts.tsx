import { View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { Text } from '@/components/ui/text';
import { createStyles } from '@/theme/styles';
import { colors, font, space } from '@/theme/tokens';

const SHIRT =
  'M36 8 11 18.5a4 4 0 0 0-2.3 2.5L3 41a3 3 0 0 0 2 3.7l14 4.3 3-5v46a4 4 0 0 0 4 4h48a4 4 0 0 0 4-4V44l3 5 14-4.3a3 3 0 0 0 2-3.7l-5.7-20a4 4 0 0 0-2.3-2.5L64 8c-3 9-25 9-28 0Z';
const TRIM = 'M34.5 8.6c3.6 11 27.4 11 31 0M6.8 34.5l14 4.2M93.2 34.5l-14 4.2';

export type Shirt = { mark: string; label: string; in: boolean; you?: boolean };

/** The team sheet: a shirt per player. Dark = in (yours is lime), dashed = open. Five across. */
export function Shirts({ shirts, label }: { shirts: Shirt[]; label: string }) {
  return (
    <View style={styles.grid} accessible accessibilityRole="image" accessibilityLabel={label}>
      {shirts.map((s, i) => {
        const fill = s.you ? colors.lime : s.in ? colors.inverse : colors.surface;
        return (
          <View key={i} style={styles.cell}>
            <View style={styles.shirt}>
              <Svg width={44} height={44} viewBox="-2 -2 104 104">
                <Path d={SHIRT} fill={fill} stroke={s.in ? fill : colors.dotOff} strokeWidth={2.5} strokeDasharray={s.in ? undefined : '6 6'} strokeLinejoin="round" />
                {s.in ? <Path d={TRIM} fill="none" stroke={s.you ? colors.charcoal : colors.lime} strokeWidth={4} /> : null}
              </Svg>
              <View style={styles.mark}>
                <Text variant="caption" style={styles.markText} color={s.you ? colors.charcoal : s.in ? colors.textOnDark : colors.textMuted} maxFontSizeMultiplier={1}>
                  {s.mark}
                </Text>
              </View>
            </View>
            <Text variant="caption" color={colors.textMuted} align="center" style={styles.name}>
              {s.label}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

const styles = createStyles(() => ({
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: space[3] },
  cell: { width: '20%', alignItems: 'center', gap: 3, paddingHorizontal: 2 },
  shirt: { width: 44, height: 44 },
  mark: { position: 'absolute', left: 0, right: 0, top: 4, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  markText: { fontFamily: font.bold },
  name: { fontSize: 11.5, lineHeight: 14 },
}));
