import { router, useLocalSearchParams } from 'expo-router';
import { useRef, type ReactNode } from 'react';
import { Pressable, ScrollView, View, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useSession } from '@/api/session';
import { LEGAL, type LegalBlock, type LegalPage } from '@/legal/content';
import { Card, Header, T, type TProps } from '@/ui/kit';
import { useTheme } from '@/ui/theme';

/** Terms, Privacy and Refund & Cancellation, read inside the app. Works signed out too (sign-in and sign-up link here). */
export default function Legal() {
  const { doc } = useLocalSearchParams<{ doc: string }>();
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const scroll = useRef<ScrollViewInstance>(null);
  const tops = useRef<Record<number, number>>({});
  const page = LEGAL[doc in LEGAL ? (doc as LegalPage) : 'terms'];
  const sections = page.blocks.flatMap((b, i) => (b.t === 'h2' ? [{ i, title: b.x }] : []));

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Header title={page.title} />
      <ScrollView ref={scroll} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 32 }}>
        <Rich size={13} color={c.dim}>
          {page.effective}
        </Rich>

        <Card style={{ marginTop: 14, paddingVertical: 6 }}>
          {sections.map((s) => (
            <Pressable
              key={s.i}
              accessibilityRole="button"
              accessibilityHint="Jumps to this section"
              onPress={() => scroll.current?.scrollTo({ y: Math.max(0, (tops.current[s.i] ?? 0) - 8), animated: true })}
              style={{ minHeight: 44, justifyContent: 'center' }}>
              <T weight="medium">{s.title}</T>
            </Pressable>
          ))}
        </Card>

        {page.blocks.map((b, i) => (
          <View key={i} onLayout={b.t === 'h2' ? (e) => void (tops.current[i] = e.nativeEvent.layout.y) : undefined}>
            <Block b={b} />
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

function Block({ b }: { b: LegalBlock }) {
  const { c } = useTheme();
  switch (b.t) {
    case 'h2':
      return (
        <T size={19} weight="semibold" accessibilityRole="header" style={{ marginTop: 30 }}>
          {b.x}
        </T>
      );
    case 'h3':
      return (
        <T size={16} weight="semibold" accessibilityRole="header" style={{ marginTop: 22 }}>
          {b.x}
        </T>
      );
    case 'li':
      return (
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
          <T color={c.dim} style={{ minWidth: 14, lineHeight: 22 }}>
            {b.n ? `${b.n}.` : '•'}
          </T>
          <Rich style={{ flex: 1 }}>{b.x}</Rich>
        </View>
      );
    case 'row':
      return (
        <Card style={{ marginTop: 10, gap: 8 }}>
          <T weight="semibold">{b.x}</T>
          {b.cells.map(([label, text]) => (
            <View key={label}>
              <T size={12} color={c.dim}>
                {label}
              </T>
              <Rich>{text}</Rich>
            </View>
          ))}
        </Card>
      );
    case 'foot':
      return (
        <Rich size={12} color={c.dim} style={{ marginTop: 28, lineHeight: 18 }}>
          {b.x}
        </Rich>
      );
    default:
      return <Rich style={{ marginTop: 12 }}>{b.x}</Rich>;
  }
}

/** Text with **bold** and [label](page) links. Links only ever open screens of this app. */
function Rich({ children, style, ...rest }: Omit<TProps, 'children'> & { children: string }) {
  const { user } = useSession();
  const open = (to: string) => {
    if (to in LEGAL) return () => router.push({ pathname: '/legal/[doc]', params: { doc: to } });
    // Delete account is in Profile & security, so it needs an account.
    if (to === 'delete-account' && user) return () => router.push('/profile');
    return undefined;
  };
  const parts: ReactNode[] = children.split(/(\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/).map((part, i) => {
    const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
    const go = link ? open(link[2]!) : undefined;
    if (link && go) {
      return (
        <T key={i} {...rest} weight="semibold" accessibilityRole="link" onPress={go} style={{ textDecorationLine: 'underline' }}>
          {link[1]}
        </T>
      );
    }
    if (link) return link[1];
    if (part.startsWith('**')) {
      return (
        <T key={i} {...rest} weight="semibold">
          {part.slice(2, -2)}
        </T>
      );
    }
    return part; // a plain string, so T can draw its ৳
  });
  return (
    <T selectable {...rest} style={[{ lineHeight: 22 }, style]}>
      {parts}
    </T>
  );
}
