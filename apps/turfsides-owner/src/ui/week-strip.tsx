import * as Haptics from 'expo-haptics';
import { CalendarDays, ChevronDown } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, View, type ScrollViewInstance } from 'react-native';

import { addDays, dayNum, longDay, monthTitle, weekdayShort } from '@/lib/format';
import { RangeCalendar } from '@/ui/calendar';
import { Sheet, T } from '@/ui/kit';
import { useTheme } from '@/ui/theme';

const CHIP = 66; // about this wide; stretched so whole boxes fill the row
const GAP = 8;
const EDGE = 16;
const BACK = 60; // days before today in the strip
const AHEAD = 120; // days after today

/** Whole boxes across a row this wide (the row stops at the page margins), none cut off. */
function chipWidth(rowW: number) {
  if (!rowW) return CHIP;
  const fit = Math.max(4, Math.round((rowW + GAP) / (CHIP + GAP)));
  return (rowW - GAP * (fit - 1)) / fit;
}

/**
 * "Select date" like the player app: the month button (opens a month calendar) and a row of date
 * boxes you swipe through. The chosen day is lime and opens first in the row (earlier days are a
 * swipe to the right); the row fits whole boxes only and snaps to them.
 */
export function WeekStrip({
  day,
  today,
  onChange,
  min,
  max,
  marked,
}: {
  day: string;
  today: string;
  onChange: (d: string) => void;
  /** First and last day that can be picked (left out = a few months either way). */
  min?: string;
  max?: string;
  /** Days with a dot under the date (the walk-in form: days with sessions picked). */
  marked?: string[];
}) {
  const { c } = useTheme();
  const [calendar, setCalendar] = useState(false);
  // Today ± a few months, plus the chosen day if it's further out (picked on the calendar).
  const days = useMemo(() => {
    const list = Array.from({ length: BACK + AHEAD + 1 }, (_, i) => addDays(today, i - BACK)).filter((d) => (!min || d >= min) && (!max || d <= max));
    return list.includes(day) ? list : [...list, day].sort();
  }, [today, day, min, max]);
  const ref = useRef<ScrollViewInstance>(null);
  const viewW = useRef(0);
  const [rowW, setRowW] = useState(0);
  const chip = chipWidth(rowW);
  const scrollX = useRef(0);
  // Bring the chosen day to the front of the row, unless it's already fully in view (a tap).
  const centre = (animated: boolean, always = false) => {
    const i = days.indexOf(day);
    if (i < 0 || !viewW.current) return;
    const step = chipWidth(viewW.current) + GAP;
    const left = i * step - scrollX.current;
    if (!always && left >= 0 && left + step - GAP <= viewW.current) return;
    ref.current?.scrollTo({ x: i * step, animated });
  };
  const first = useRef(true);
  useEffect(() => {
    centre(!first.current, first.current);
    first.current = false;
    // Only when the chosen day changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day]);

  // The row got its width, or a new one (a tablet turned): the boxes have a new size, so line them up again.
  useEffect(() => {
    if (!rowW) return;
    const id = requestAnimationFrame(() => centre(false, true));
    return () => cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rowW]);

  const pick = (d: string) => {
    void Haptics.selectionAsync().catch(() => {});
    onChange(d);
  };

  return (
    <View style={{ backgroundColor: c.bg, paddingTop: 14, paddingBottom: 12, gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: EDGE }}>
        <T size={17} weight="semibold">
          Select date
        </T>
        <Pressable accessibilityRole="button" accessibilityLabel={`${monthTitle(day)}. Pick a date on the calendar`} hitSlop={6} onPress={() => setCalendar(true)} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36, opacity: pressed ? 0.6 : 1 })}>
          <CalendarDays size={18} color={c.text} strokeWidth={1.8} />
          <T size={14} weight="medium">
            {monthTitle(day)}
          </T>
          <ChevronDown size={16} color={c.text} strokeWidth={2.2} />
        </Pressable>
      </View>
      <ScrollView
        ref={ref}
        horizontal
        showsHorizontalScrollIndicator={false}
        onLayout={(e) => {
          const w = e.nativeEvent.layout.width;
          viewW.current = w;
          setRowW(w);
        }}
        onScroll={(e) => (scrollX.current = e.nativeEvent.contentOffset.x)}
        scrollEventThrottle={32}
        snapToInterval={chip + GAP}
        decelerationRate="fast"
        // Clipped at the page margins (not the screen edge), so no box ever shows half.
        style={{ marginHorizontal: EDGE }}
        contentContainerStyle={{ gap: GAP }}
      >
        {days.map((d) => {
          const on = d === day;
          const isToday = d === today;
          return (
            <Pressable
              key={d}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`${longDay(d)}${isToday ? ', today' : ''}${marked?.includes(d) ? ', sessions picked' : ''}`}
              onPress={() => pick(d)}
              style={({ pressed }) => ({
                width: chip,
                height: 72,
                borderRadius: 12,
                alignItems: 'center',
                justifyContent: 'center',
                gap: 2,
                backgroundColor: on ? c.lime : c.card,
                borderWidth: 1,
                borderColor: on ? c.lime : c.line,
                transform: [{ scale: pressed ? 0.94 : 1 }],
              })}
            >
              <T size={13} weight={isToday ? 'semibold' : 'regular'} color={on ? c.onLime : isToday ? c.limeText : c.dim}>
                {isToday ? 'Today' : weekdayShort(d)}
              </T>
              <T size={17} weight="bold" color={on ? c.onLime : c.text}>
                {String(dayNum(d)).padStart(2, '0')}
              </T>
              {marked?.includes(d) ? (
                <View style={{ position: 'absolute', bottom: 6, width: 5, height: 5, borderRadius: 3, backgroundColor: on ? c.onLime : c.limeText }} />
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>

      <Sheet visible={calendar} onClose={() => setCalendar(false)} title="Select date">
        <RangeCalendar
          from={day}
          to=""
          min={min}
          max={max}
          onChange={(r) => {
            setCalendar(false);
            pick(r.to || r.from);
          }}
        />
      </Sheet>
    </View>
  );
}
