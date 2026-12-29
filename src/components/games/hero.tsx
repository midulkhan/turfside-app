import { Image, type ImageSource } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { ChevronRight, Navigation } from 'lucide-react-native';
import { Linking, Pressable, StyleSheet, View } from 'react-native';

import { Block } from '@/components/games/bits';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import { useVenue } from '@/features/api/queries';
import { createStyles } from '@/theme/styles';
import { colors, radius, space, withAlpha } from '@/theme/tokens';

/** The dark top of a game or request: where it stands, who plays, and the four facts. */
export function GameHero({
  photo,
  pill,
  live,
  countdown,
  title,
  note,
  venue,
  facts,
}: {
  photo: string | ImageSource | number | null;
  pill: string;
  /** Lime pill (still going); grey when it's over or closed. */
  live: boolean;
  countdown?: string | null;
  title: string;
  /** "Friday night friendly at", before the turf's name. */
  note: string;
  venue: { id: string; name: string };
  facts: [string, string][];
}) {
  const base = colors.inverse;
  return (
    <View style={styles.hero}>
      {photo ? (
        <>
          <Image source={photo} style={StyleSheet.absoluteFill} contentFit="cover" contentPosition="right center" cachePolicy="memory-disk" transition={180} />
          {/* The photo comes through at the top right; behind the words it stays dark enough to read. */}
          <LinearGradient colors={[withAlpha(base, 0.96), withAlpha(base, 0.84), withAlpha(base, 0.5)]} start={{ x: 0, y: 0.7 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} />
          <LinearGradient colors={[withAlpha(base, 0), withAlpha(base, 0.92)]} start={{ x: 0, y: 0.2 }} end={{ x: 0, y: 0.75 }} style={StyleSheet.absoluteFill} />
        </>
      ) : null}
      <View style={styles.pills}>
        <View style={[styles.pill, live ? styles.pillLive : styles.pillOff]}>
          <Text variant="labelStrong" color={live ? colors.charcoal : colors.textOnDark}>
            {pill}
          </Text>
        </View>
        {countdown ? (
          <Text variant="labelStrong" color={colors.textOnDark}>
            {countdown}
          </Text>
        ) : null}
      </View>
      <View style={styles.titles}>
        <Text variant="h1" color={colors.textOnDark} accessibilityRole="header">
          {title}
        </Text>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={`${note} ${venue.name}. Open the turf`}
          onPress={() => router.push({ pathname: '/venue/[id]', params: { id: venue.id } })}
          hitSlop={8}
          style={({ pressed }) => pressed && styles.pressed}>
          <Text variant="body" color={colors.textOnDark}>
            {note} <Text variant="bodyStrong" color={colors.lime}>{`${venue.name}\u00A0›`}</Text>
          </Text>
        </Pressable>
      </View>
      <View style={styles.facts}>
        {facts.map(([k, v]) => (
          <View key={k} style={styles.fact}>
            <Text variant="caption" color={colors.textOnDarkMuted}>
              {k}
            </Text>
            <Text variant="bodyStrong" color={colors.textOnDark}>
              {v}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

export function HostCard({ name, avatar, title, text }: { name: string; avatar: string | null; title: string; text: string }) {
  return (
    <Card style={styles.host}>
      <Avatar name={name} uri={avatar} size={52} />
      <View style={styles.hostText}>
        <Text variant="title">{title}</Text>
        <Text variant="label" color={colors.textMuted}>
          {text}
        </Text>
      </View>
    </Card>
  );
}

/** Where it is: the turf's full address and directions (the owner's exact map link when there is one). */
export function WhereCard({ venue }: { venue: { id: string; name: string; area: string; city?: string; latitude?: number | null; longitude?: number | null } }) {
  const v = useVenue(venue.id).data;
  const place = [venue.area, venue.city].filter(Boolean).join(', ');
  const lat = v?.latitude ?? venue.latitude;
  const lng = v?.longitude ?? venue.longitude;
  const go = () =>
    void Linking.openURL(
      v?.mapUrl || `https://www.google.com/maps/search/?api=1&query=${lat != null && lng != null ? `${lat},${lng}` : encodeURIComponent(`${venue.name} ${place}`)}`,
    );
  return (
    <Block title="Where it is">
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`Open ${venue.name}`}
        onPress={() => router.push({ pathname: '/venue/[id]', params: { id: venue.id } })}
        style={({ pressed }) => [styles.where, pressed && styles.pressed]}>
        <View style={styles.hostText}>
          <Text variant="bodyStrong">{venue.name}</Text>
          <Text variant="label" color={colors.textMuted}>
            {v?.address || place}
          </Text>
        </View>
        <ChevronRight size={20} color={colors.textMuted} strokeWidth={2} />
      </Pressable>
      <Button small variant="dark" label="Get directions" icon={Navigation} onPress={go} />
    </Block>
  );
}

const styles = createStyles(() => ({
  hero: { borderRadius: radius.xl, overflow: 'hidden', backgroundColor: colors.inverse, padding: space[5], gap: space[5] },
  pressed: { opacity: 0.6 },
  pills: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: space[3], rowGap: space[2] },
  pill: { minHeight: 32, justifyContent: 'center', paddingHorizontal: space[3], borderRadius: radius.pill },
  pillLive: { backgroundColor: colors.lime },
  pillOff: { backgroundColor: 'rgba(255,255,255,0.18)' },
  titles: { gap: space[1], paddingTop: space[4] },
  facts: { flexDirection: 'row', flexWrap: 'wrap', rowGap: space[3], columnGap: space[3], paddingTop: space[4], borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.16)' },
  fact: { flexBasis: '46%', flexGrow: 1, gap: 2 },
  host: { flexDirection: 'row', alignItems: 'center', gap: space[3] },
  hostText: { flex: 1, minWidth: 0, gap: 2 },
  where: { flexDirection: 'row', alignItems: 'center', gap: space[2] },
}));
