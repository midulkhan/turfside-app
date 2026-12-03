import * as Haptics from 'expo-haptics';
import { CalendarDays, ChevronDown } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, View, type ScrollViewInstance } from 'react-native';

import { addDays, dayNum, longDay, monthTitle, weekdayShort } from '@/lib/format';
import { RangeCalendar } from '@/ui/calendar';
import { Sheet, T } from '@/ui/kit';
import { useTheme } from '@/ui/theme';

const CHIP = 66;
const GAP = 8;
const EDGE = 16;
const BACK = 60; // days before today in the strip
const AHEAD = 120; // days after today

/**
 * "Select date" like the player app: the month button (opens a month calendar) and a row of date
 * boxes you swipe through. The chosen day is lime; it scrolls to the middle when picked.
 */
export function WeekStrip({ day, today, onChange }: { day: string; today: string; onChange: (d: string) => void }) {
  const { c } = useTheme();
  const [calendar, setCalendar] = useState(false);
  // Today ± a few months, plus the chosen day if it's further out (picked on the calendar).
  const days = useMemo(() => {
    const list = Array.from({ length: BACK + AHEAD + 1 }, (_, i) => addDays(today, i - BACK));
    return list.includes(day) ? list : [...list, day].sort();
  }, [today, day]);
  const ref = useRef<ScrollViewInstance>(null);
  const viewW = useRef(0);
  const centre = (animated: boolean) => {
    const i = days.indexOf(day);
    if (i < 0 || !viewW.current) return;
    ref.current?.scrollTo({ x: Math.max(0, EDGE + i * (CHIP + GAP) - (viewW.current - CHIP) / 2), animated });
  };
  const first = useRef(true);
  useEffect(() => {
    centre(!first.current);
    first.current = false;
    // Only when the chosen day changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day]);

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
          const firstLayout = !viewW.current;
          viewW.current = e.nativeEvent.layout.width;
          if (firstLayout) centre(false);
        }}
        contentContainerStyle={{ gap: GAP, paddingHorizontal: EDGE }}
      >
        {days.map((d) => {
          const on = d === day;
          const isToday = d === today;
          return (
            <Pressable
              key={d}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`${longDay(d)}${isToday ? ', today' : ''}`}
              onPress={() => pick(d)}
              style={({ pressed }) => ({
                width: CHIP,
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
            </Pressable>
          );
        })}
      </ScrollView>

      <Sheet visible={calendar} onClose={() => setCalendar(false)} title="Select date">
        <RangeCalendar
          from={day}
          to=""
          onChange={(r) => {
            setCalendar(false);
            pick(r.to || r.from);
          }}
        />
      </Sheet>
    </View>
  );
}
