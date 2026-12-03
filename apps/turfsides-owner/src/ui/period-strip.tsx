import { useRef, type ReactNode } from 'react';
import { Pressable, ScrollView, View, type ScrollViewInstance } from 'react-native';

import { T } from '@/ui/kit';
import { useTheme } from '@/ui/theme';

const EDGE = 16;
const GAP = 8;

export type StripItem = { key: string; top: string; main: string; from: string; to: string; now?: boolean };

/**
 * A row of period chips you swipe left and right (days, weeks, 30-day stretches or months), like
 * the day strip on the day sheet. Opens centred on the chosen one (or on now, when none is
 * chosen); tap a chip to show that period. `lead` stays fixed on the left (e.g. "Upcoming").
 */
export function PeriodStrip({ items, value, onSelect, width, lead }: { items: StripItem[]; value: string; onSelect: (it: StripItem) => void; width: number; lead?: ReactNode }) {
  const { c } = useTheme();
  const ref = useRef<ScrollViewInstance>(null);
  const viewW = useRef(0);
  const padL = lead ? GAP : EDGE;
  // Centre the chosen chip the first time the strip is laid out for this list.
  const centredFor = useRef('');
  const listKey = `${items[0]?.key}:${items.length}`;
  // Scroll so chip `i` sits in the middle, with its neighbours showing on both sides.
  const scrollToChip = (i: number, animated: boolean) =>
    ref.current?.scrollTo({ x: Math.max(0, padL + i * (width + GAP) - (viewW.current - width) / 2), animated });
  const centre = () => {
    if (centredFor.current === listKey || !viewW.current) return;
    let i = items.findIndex((x) => x.key === value);
    if (i < 0) i = items.findIndex((x) => x.now);
    if (i < 0) return;
    centredFor.current = listKey;
    scrollToChip(i, false);
  };

  return (
    // Runs edge to edge (past the page padding) so chips slide in from the screen's sides.
    <View style={{ flexDirection: 'row', alignItems: 'center', marginHorizontal: -EDGE }}>
      {lead ? <View style={{ paddingLeft: EDGE, paddingRight: GAP, borderRightWidth: 1, borderRightColor: c.line }}>{lead}</View> : null}
      <ScrollView
        ref={ref}
        horizontal
        showsHorizontalScrollIndicator={false}
        onLayout={(e) => {
          viewW.current = e.nativeEvent.layout.width;
          centre();
        }}
        onContentSizeChange={centre}
        style={{ flex: 1 }}
        contentContainerStyle={{ gap: GAP, paddingLeft: padL, paddingRight: EDGE }}
      >
        {items.map((it, i) => {
          const on = it.key === value;
          return (
            <Pressable
              key={it.key}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`${it.top} ${it.main}`}
              onPress={() => {
                scrollToChip(i, true);
                onSelect(it);
              }}
              style={({ pressed }) => ({
                width,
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
