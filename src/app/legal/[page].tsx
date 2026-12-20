import { router, useLocalSearchParams } from 'expo-router';
import { useRef, type ReactNode } from 'react';
import { Pressable, ScrollView, View, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Card, Divider } from '@/components/ui/card';
import { ScreenHeader } from '@/components/ui/headers';
import { StickyHeader, useScrolled } from '@/components/ui/sticky-header';
import { Text, type AppTextProps } from '@/components/ui/text';
import { openLegal } from '@/features/legal';
import { LEGAL, type LegalBlock, type LegalPage } from '@/features/legal-content';
import { createStyles } from '@/theme/styles';
import { colors, gutter, space } from '@/theme/tokens';

const isPage = (p?: string): p is LegalPage => !!p && Object.keys(LEGAL).includes(p);

/** Terms, Privacy, Refund & Cancellation and Account deletion, read inside the app. Open to guests too. */
export default function Legal() {
  const params = useLocalSearchParams<{ page: string }>();
  const insets = useSafeAreaInsets();
  const scrolled = useScrolled();
  const scroll = useRef<ScrollViewInstance>(null);
  const tops = useRef<Record<number, number>>({});
  const doc = LEGAL[isPage(params.page) ? params.page : 'terms'];
  const sections = doc.blocks.flatMap((b, i) => (b.t === 'h2' ? [{ i, title: b.x }] : []));

  return (
    <View style={styles.root}>
      <StickyHeader progress={scrolled.progress}>
        <ScreenHeader title={doc.title} onBack={() => router.back()} />
      </StickyHeader>
      <ScrollView
        ref={scroll}
        onScroll={scrolled.onScroll}
        scrollEventThrottle={16}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space[8] }]}>
        <Rich variant="label" color={colors.textMuted}>
          {doc.effective}
        </Rich>

        <Card padded={false} style={styles.contents}>
          {sections.map((s, n) => (
            <View key={s.i}>
              {n > 0 ? <Divider /> : null}
              <Pressable
                accessibilityRole="button"
                accessibilityHint="Jumps to this section"
                onPress={() => scroll.current?.scrollTo({ y: Math.max(0, (tops.current[s.i] ?? 0) - space[2]), animated: true })}
                style={({ pressed }) => [styles.jump, pressed && styles.pressed]}>
                <Text variant="label">{s.title}</Text>
              </Pressable>
            </View>
          ))}
        </Card>

        {doc.blocks.map((b, i) => (
          <View
            key={i}
            onLayout={(e) => {
              if (b.t === 'h2') tops.current[i] = e.nativeEvent.layout.y;
            }}>
            <Block b={b} />
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

function Block({ b }: { b: LegalBlock }) {
  switch (b.t) {
    case 'h2':
      return (
        <Text variant="h3" accessibilityRole="header" style={styles.h2}>
          {b.x}
        </Text>
      );
    case 'h3':
      return (
        <Text variant="bodyStrong" accessibilityRole="header" style={styles.h3}>
          {b.x}
        </Text>
      );
    case 'li':
      return (
        <View style={styles.item}>
          <Text color={colors.textMuted} style={styles.marker}>
            {b.n ? `${b.n}.` : '•'}
          </Text>
          <Rich style={styles.flex}>{b.x}</Rich>
        </View>
      );
    case 'row':
      return (
        <Card style={styles.card}>
          <Text variant="bodyStrong">{b.x}</Text>
          {b.cells.map(([label, text]) => (
            <View key={label} style={styles.cell}>
              <Text variant="caption" color={colors.textMuted}>
                {label}
              </Text>
              <Rich>{text}</Rich>
            </View>
          ))}
        </Card>
      );
    case 'foot':
      return (
        <Rich variant="caption" color={colors.textMuted} style={styles.foot}>
          {b.x}
        </Rich>
      );
    default:
      return <Rich style={styles.p}>{b.x}</Rich>;
  }
}

/** Text with **bold** and [label](page) links. A link only ever opens another page here. */
function Rich({ children, variant = 'body', ...rest }: Omit<AppTextProps, 'children'> & { children: string }) {
  const strong = variant === 'body' ? 'bodyStrong' : 'labelStrong';
  const parts: ReactNode[] = children.split(/(\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/).map((part, i) => {
    const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
    if (link) {
      const to = link[2];
      if (!isPage(to)) return link[1];
      return (
        <Text key={i} variant={strong} color={rest.color} accessibilityRole="link" onPress={() => openLegal(to)} style={styles.link}>
          {link[1]}
        </Text>
      );
    }
    if (part.startsWith('**'))
      return (
        <Text key={i} variant={strong} color={rest.color}>
          {part.slice(2, -2)}
        </Text>
      );
    return part; // a plain string, so Text can draw its ৳
  });
  return (
    <Text selectable variant={variant} {...rest}>
      {parts}
    </Text>
  );
}

const styles = createStyles(() => ({
  root: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1 },
  content: { paddingHorizontal: gutter, paddingTop: space[2] },
  contents: { marginTop: space[4], overflow: 'hidden' },
  jump: { minHeight: 48, justifyContent: 'center', paddingHorizontal: space[4], paddingVertical: space[2] },
  pressed: { backgroundColor: colors.bg },
  h2: { marginTop: space[7] },
  h3: { marginTop: space[5] },
  p: { marginTop: space[3] },
  item: { flexDirection: 'row', gap: space[2], marginTop: space[3] },
  marker: { minWidth: 16 },
  card: { marginTop: space[3], gap: space[3] },
  cell: { gap: 2 },
  foot: { marginTop: space[7] },
  link: { textDecorationLine: 'underline' },
}));
