import { useRef, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, View, type ScrollViewInstance } from 'react-native';

import { T } from '@/ui/kit';
import { useTheme } from '@/ui/theme';

const EDGE = 16;
const GAP = 8;

export type StripItem = { key: string; top: string; main: string; from: string; to: string; now?: boolean };

/**
 * A row of period chips you swipe left and right (days, weeks, 30-day stretches or months), like
 * the day strip on the day sheet. Opens with the chosen one (or now, when none is chosen) first
 * in the row; tap a chip to show that period. `lead` stays fixed on the left (e.g. "Upcoming").
 * Chips stretch a little so only whole ones show, and swiping snaps to them.
 */
export function PeriodStrip({ items, value, onSelect, width, lead }: { items: StripItem[]; value: string; onSelect: (it: StripItem) => void; width: number; lead?: ReactNode }) {
  const { c } = useTheme();
  const ref = useRef<ScrollViewInstance>(null);
  const viewW = useRef(0);
  const [rowW, setRowW] = useState(0);
  const padL = lead ? GAP : EDGE;
  // `width` is the rough size; stretch it so whole chips fill the row, none cut off.
  const chipFor = (w: number) => {
    if (!w) return width;
    const fit = Math.max(1, Math.round((w + GAP) / (width + GAP)));
    return (w - GAP * (fit - 1)) / fit;
  };
  const chip = chipFor(rowW);
  // Centre the chosen chip the first time the strip is laid out for this list.
  const centredFor = useRef('');
  const listKey = `${items[0]?.key}:${items.length}`;
  // Scroll so chip `i` is the first in the row (the end of the list stops it sooner).
  const scrollToChip = (i: number, animated: boolean) => ref.current?.scrollTo({ x: i * (chipFor(viewW.current) + GAP), animated });
  const centre = () => {
    if (centredFor.current === listKey || !viewW.current) return;
    let i = items.findIndex((x) => x.key === value);
    if (i < 0) i = items.findIndex((x) => x.now);
    if (i < 0) return;
    centredFor.current = listKey;
    scrollToChip(i, false);
  };

  return (
    // The lead sits in the page margin; the chips scroll between it and the right margin.
    <View style={{ flexDirection: 'row', alignItems: 'center', marginHorizontal: -EDGE }}>
      {lead ? <View style={{ paddingLeft: EDGE, paddingRight: GAP, borderRightWidth: 1, borderRightColor: c.line }}>{lead}</View> : null}
      <ScrollView
        ref={ref}
        horizontal
        showsHorizontalScrollIndicator={false}
        onLayout={(e) => {
          viewW.current = e.nativeEvent.layout.width;
          setRowW(e.nativeEvent.layout.width);
          requestAnimationFrame(centre);
        }}
        onContentSizeChange={() => requestAnimationFrame(centre)}
        snapToInterval={chip + GAP}
        decelerationRate="fast"
        // Clipped at the margins (not the screen edge), so no chip ever shows half.
        style={{ flex: 1, marginLeft: padL, marginRight: EDGE }}
        contentContainerStyle={{ gap: GAP }}
      >
        {items.map((it) => {
          const on = it.key === value;
          return (
            <Pressable
              key={it.key}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`${it.top} ${it.main}`}
              onPress={() => onSelect(it)}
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
                opacity: pressed ? 0.8 : 1,
              })}
            >
              <T size={13} weight={it.now ? 'semibold' : 'regular'} color={on ? c.onLime : it.now ? c.limeText : c.dim} numberOfLines={1}>
                {it.top}
              </T>
              <T size={17} weight="bold" color={on ? c.onLime : c.text} numberOfLines={1}>
                {it.main}
              </T>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}
