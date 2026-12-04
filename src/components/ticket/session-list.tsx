import { View } from 'react-native';

import { Text } from '@/components/ui/text';
import { dayOfMonth, formatRange, weekday, type DayKey } from '@/lib/time';
import { colors, radius, space } from '@/theme/tokens';
import { createStyles } from '@/theme/styles';

/**
 * A ticket with gaps between its times (one QR covers them all): one clear row per session,
 * numbered in order, with its duration. Days are shown only when the ticket spans more than one.
 */
export function SessionList({ times }: { times: { day: DayKey; start: number; end: number }[] }) {
  const manyDays = new Set(times.map((t) => t.day)).size > 1;
  return (
    <View style={styles.sessions} accessibilityRole="list" accessibilityLabel={`${times.length} sessions on this ticket`}>
      {times.map((t, i) => (
        <View key={`${t.day}-${t.start}`} style={[styles.session, i > 0 && styles.sessionRule]}>
          <View style={styles.sessionNo}>
            <Text variant="caption" style={styles.sessionNoText}>
              {i + 1}
            </Text>
          </View>
          <View style={styles.flex}>
            {manyDays ? (
              <Text variant="caption" color={colors.textMuted}>
                {weekday(t.day)} {dayOfMonth(t.day)}
              </Text>
            ) : null}
            <Text variant="bodyStrong" numberOfLines={1}>
              {formatRange(t.start, t.end)}
            </Text>
          </View>
          <View style={styles.sessionLen}>
            <Text variant="caption" color={colors.textMuted}>
              {formatShort(t.end - t.start)}
            </Text>
          </View>
        </View>
      ))}
    </View>
  );
}

/** "1 hr", "90 min", "2 hr" for the session chips. */
const formatShort = (mins: number) => (mins % 60 === 0 ? `${mins / 60} hr` : `${mins} min`);

const styles = createStyles(() => ({
  flex: { flex: 1 },
  sessions: {
    marginTop: -space[1],
    marginBottom: space[4],
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceMuted,
    paddingHorizontal: space[3],
  },
  session: { flexDirection: 'row', alignItems: 'center', gap: space[3], paddingVertical: space[3] },
  sessionRule: { borderTopWidth: 1, borderTopColor: colors.border },
  sessionNo: {
    width: 26,
    height: 26,
    borderRadius: radius.pill,
    backgroundColor: colors.lime,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sessionNoText: { color: colors.charcoal, fontFamily: 'Geist_700Bold' },
  sessionLen: {
    paddingHorizontal: space[2],
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
}));
