import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { addDays, monthTitle, todayDhaka } from '@/lib/format';
import { T } from '@/ui/kit';
import { useTheme } from '@/ui/theme';

/** Weeks run Monday to Sunday, the same as Stats and the Daily summary. */
const WEEK = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

/** First day of the month `n` months from the one holding `day` ('YYYY-MM-01'). */
function shiftMonth(day: string, n: number) {
  const d = new Date(`${day.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * Pick a date range on a month calendar: tap the first day, then the last. A tap before the first
 * day moves the start; a tap once both are set starts a new range.
 */
export function RangeCalendar({
  from,
  to,
  onChange,
  min,
  max,
}: {
  from: string;
  to: string;
  onChange: (r: { from: string; to: string }) => void;
  /** Days before this are greyed out and can't be picked. */
  min?: string;
  /** Days after this, the same. */
  max?: string;
}) {
  const { c, dark } = useTheme();
  const today = todayDhaka();
  const [month, setMonth] = useState(() => shiftMonth(to || from || today, 0));

  const first = new Date(`${month}T00:00:00Z`);
  const lead = (first.getUTCDay() + 6) % 7;
  const len = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const cells: (string | null)[] = [...Array<null>(lead).fill(null), ...Array.from({ length: len }, (_, i) => addDays(month, i))];
  while (cells.length % 7) cells.push(null);

  const tap = (d: string) => {
    if (!from || to) return onChange({ from: d, to: '' });
    if (d < from) return onChange({ from: d, to: '' });
    onChange({ from, to: d });
  };
  const strong = dark ? c.lime : c.hero;
  const onStrong = dark ? c.onLime : '#ffffff';

  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Previous month" hitSlop={8} onPress={() => setMonth(shiftMonth(month, -1))} style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}>
          <ChevronLeft size={20} color={c.text} />
        </Pressable>
        <T weight="semibold" align="center" style={{ flex: 1 }}>
          {monthTitle(month)}
        </T>
        <Pressable accessibilityRole="button" accessibilityLabel="Next month" hitSlop={8} onPress={() => setMonth(shiftMonth(month, 1))} style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}>
          <ChevronRight size={20} color={c.text} />
        </Pressable>
      </View>
      <View style={{ flexDirection: 'row' }}>
        {WEEK.map((w, i) => (
          <T key={i} size={11} weight="semibold" color={c.dim} align="center" style={{ width: `${100 / 7}%` }}>
            {w}
          </T>
        ))}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 4 }}>
        {cells.map((d, i) => {
          if (!d) return <View key={`e${i}`} style={{ width: `${100 / 7}%`, height: 38 }} />;
          const end = d === from || d === to;
          const out = (!!min && d < min) || (!!max && d > max);
          const inside = !!from && !!to && d > from && d < to;
          // The light band joins the days between the ends; it starts or stops halfway into an end cell.
          const bandLeft = (inside || (d === to && from && to && from !== to)) as boolean;
          const bandRight = (inside || (d === from && to && from !== to)) as boolean;
          return (
            <View key={d} style={{ width: `${100 / 7}%`, height: 38, justifyContent: 'center' }}>
              {bandLeft || bandRight ? (
                <View style={{ position: 'absolute', top: 2, bottom: 2, left: bandLeft ? 0 : '50%', right: bandRight ? 0 : '50%', backgroundColor: c.limeSoft }} />
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={d}
                accessibilityState={{ selected: end, disabled: out }}
                disabled={out}
                onPress={() => tap(d)}
                style={{ alignSelf: 'center', width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: end ? strong : 'transparent', borderWidth: d === today && !end ? 1 : 0, borderColor: c.line }}
              >
                <T size={14} weight={end || d === today ? 'semibold' : 'regular'} color={end ? onStrong : out ? c.subtle : c.text} style={out ? { opacity: 0.6 } : undefined}>
                  {String(Number(d.slice(8)))}
                </T>
              </Pressable>
            </View>
          );
        })}
      </View>
    </View>
  );
}
