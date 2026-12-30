import { router } from 'expo-router';
import { Briefcase, Check, House, LocateFixed, MapPin, MapPinned, Pencil, Plus, Trash2, X } from 'lucide-react-native';
import { createElement, useRef } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
import Swipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import Animated, { FadeOut, LinearTransition, useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Alert } from '@/components/ui/dialog';
import { Overline } from '@/components/ui/headers';
import { IconButton } from '@/components/ui/icon-button';
import { StickyHeader, useScrolled } from '@/components/ui/sticky-header';
import { Skeleton } from '@/components/ui/skeleton';
import { Text } from '@/components/ui/text';
import { toast } from '@/components/ui/toast';
import { useDeletePlace, usePlaces } from '@/features/api/queries';
import type { SavedPlace } from '@/features/api/types';
import { errorMessage } from '@/features/session/pending-signup';
import { useAuthGate } from '@/features/session/auth-gate';
import { useSession } from '@/features/session/session';
import { addressLine, useLocate } from '@/features/session/use-locate';
import { haptic } from '@/lib/haptics';
import { colors, gutter, radius, space } from '@/theme/tokens';
import { createStyles } from '@/theme/styles';

export const placeIcon = (label: string) => (/^home$/i.test(label) ? House : /^work$/i.test(label) ? Briefcase : MapPin);
const placeLine = (p: Pick<SavedPlace, 'name' | 'city' | 'address'>) => addressLine(p.address ? [p.address] : [p.name, p.city]);

/**
 * Full-screen location picker (Foodpanda style): live location, add a new
 * location on the map, or pick / edit a saved one. Choosing closes the screen,
 * and Explore refilters straight away because its query depends on the place.
 */
export default function Locations() {
  const scrolled = useScrolled();
  const insets = useSafeAreaInsets();
  const { place, setPlace, user } = useSession();
  const { requireAuth } = useAuthGate();
  const { locate, locating } = useLocate();
  const places = usePlaces(!!user);
  const remove = useDeletePlace();
  const openRow = useRef<SwipeableMethods | null>(null);

  const drop = (p: SavedPlace) => {
    haptic.select();
    openRow.current = null;
    // Still browsing from there: keep the area, it just isn't a saved place any more.
    if (place.savedId === p.id) setPlace({ ...place, source: 'map', savedId: undefined, label: undefined });
    remove.mutate(p.id, {
      onSuccess: () => toast(`${p.label} deleted`),
      onError: (e) => Alert.alert('Couldn’t delete this location', errorMessage(e)),
    });
  };

  const useLive = async () => {
    if (await locate()) router.back();
  };

  const choose = (p: SavedPlace) => {
    haptic.select();
    setPlace({ name: p.name, city: p.city, lat: p.lat, lng: p.lng, source: 'saved', savedId: p.id, label: p.label });
    router.back();
  };

  return (
    <View style={styles.root}>
      <StickyHeader progress={scrolled.progress} style={styles.sticky}>
        <View style={styles.header}>
          <IconButton icon={X} label="Close" onPress={() => router.back()} />
          <Text variant="title" style={styles.title}>
            Choose location
          </Text>
          <View style={styles.headerSpacer} />
        </View>
      </StickyHeader>

      <ScrollView
        onScroll={scrolled.onScroll}
        scrollEventThrottle={16}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space[8] }]}
        showsVerticalScrollIndicator={false}>
        <View style={styles.actions}>
          <ActionRow
            icon={LocateFixed}
            title="Use my current location"
            detail={place.source === 'gps' ? `Now: ${[place.name, place.city].filter(Boolean).join(', ')}` : 'Most accurate distances'}
            active={place.source === 'gps'}
            busy={locating}
            onPress={useLive}
          />
          <ActionRow
            icon={user ? Plus : MapPinned}
            title={user ? 'Add new location' : 'Choose on the map'}
            detail={user ? 'Pick it on the map and save it' : 'Pick an area to see turfs near it'}
            onPress={() => router.push({ pathname: '/pick-location', params: { mode: 'new' } })}
          />
        </View>

        {/* Saved places belong to an account. */}
        {!user ? (
          <Pressable accessibilityRole="button" onPress={() => requireAuth('Sign in to save your places')} style={styles.empty}>
            <Text variant="body" color={colors.textMuted} align="center">
              Sign in to save Home, Work and the places you usually play.
            </Text>
          </Pressable>
        ) : null}

        {!user ? null : (
          <>
            <View style={styles.overline}>
              <Overline>Saved locations</Overline>
              {places.data?.length ? (
                <Text variant="caption" color={colors.textMuted}>
                  Swipe left to delete
                </Text>
              ) : null}
            </View>
            {places.isPending ? (
              <View style={styles.list}>
                <Skeleton height={76} r={radius.lg} />
                <Skeleton height={76} r={radius.lg} />
              </View>
            ) : places.isError ? (
              <Pressable accessibilityRole="button" onPress={() => places.refetch()} style={styles.empty}>
                <Text variant="body" color={colors.textMuted} align="center">
                  Couldn’t load your saved locations. Tap to try again.
                </Text>
              </Pressable>
            ) : places.data.length === 0 ? (
              <View style={styles.empty}>
                <Text variant="body" color={colors.textMuted} align="center">
                  No saved locations yet. Add Home, Work or anywhere you usually play.
                </Text>
              </View>
            ) : (
              <View style={styles.list}>
                {places.data.map((p) => (
                  <PlaceRow
                    key={p.id}
                    p={p}
                    active={place.savedId === p.id}
                    onChoose={() => choose(p)}
                    onDelete={() => drop(p)}
                    onSwipe={(row) => {
                      // One row open at a time.
                      if (openRow.current !== row) openRow.current?.close();
                      openRow.current = row;
                    }}
                  />
                ))}
              </View>
            )}
          </>
        )}
      </ScrollView>
    </View>
  );
}

const DELETE_W = 84;

/** A saved place. Tap to use it, the pencil to edit it, swipe left for Delete. */
function PlaceRow({
  p,
  active,
  onChoose,
  onDelete,
  onSwipe,
}: {
  p: SavedPlace;
  active: boolean;
  onChoose: () => void;
  onDelete: () => void;
  onSwipe: (row: SwipeableMethods | null) => void;
}) {
  const swipe = useRef<SwipeableMethods>(null);
  return (
    <Animated.View layout={LinearTransition.duration(220)} exiting={FadeOut.duration(160)}>
      <Swipeable
        ref={swipe}
        friction={1.4}
        rightThreshold={DELETE_W / 2}
        overshootRight={false}
        onSwipeableWillOpen={() => onSwipe(swipe.current)}
        containerStyle={styles.swipe}
        renderRightActions={(progress) => <DeleteAction label={p.label} progress={progress} onPress={onDelete} />}>
        <View style={[styles.place, active && styles.placeActive]}>
          <Pressable
            accessibilityRole="radio"
            accessibilityState={{ selected: active }}
            accessibilityLabel={`${p.label}, ${placeLine(p)}`}
            accessibilityActions={[{ name: 'delete', label: `Delete ${p.label}` }]}
            onAccessibilityAction={(e) => e.nativeEvent.actionName === 'delete' && onDelete()}
            onPress={onChoose}
            style={({ pressed }) => [styles.placeMain, pressed && styles.pressed]}>
            <View style={[styles.icon, active && styles.iconActive]}>
              {createElement(placeIcon(p.label), { size: 20, color: colors.ink, strokeWidth: 2 })}
            </View>
            <View style={styles.flex}>
              <View style={styles.labelRow}>
                <Text variant="bodyStrong" style={styles.shrink}>
                  {p.label}
                </Text>
                {active ? <Check size={16} color={colors.limeText} strokeWidth={3} /> : null}
              </View>
              <Text variant="label" color={colors.textMuted}>
                {placeLine(p)}
              </Text>
            </View>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Edit ${p.label}`}
            hitSlop={8}
            onPress={() => router.push({ pathname: '/pick-location', params: { mode: 'edit', id: p.id } })}
            style={styles.edit}>
            <Pencil size={18} color={colors.ink} strokeWidth={1.9} />
          </Pressable>
        </View>
      </Swipeable>
    </Animated.View>
  );
}

/** Its own rounded tile beside the row; it grows in as the row slides away. */
function DeleteAction({ label, progress, onPress }: { label: string; progress: SharedValue<number>; onPress: () => void }) {
  const style = useAnimatedStyle(() => {
    const p = Math.min(1, progress.get());
    return { opacity: p, transform: [{ scale: 0.8 + p * 0.2 }] };
  });
  return (
    <Animated.View style={[styles.deleteWrap, style]}>
      <Pressable accessibilityRole="button" accessibilityLabel={`Delete ${label}`} onPress={onPress} style={({ pressed }) => [styles.delete, pressed && styles.deletePressed]}>
        <Trash2 size={20} color={colors.danger} strokeWidth={2} />
        <Text variant="caption" color={colors.danger} style={styles.deleteText}>
          Delete
        </Text>
      </Pressable>
    </Animated.View>
  );
}

function ActionRow({
  icon: Icon,
  title,
  detail,
  onPress,
  active,
  busy,
}: {
  icon: typeof MapPin;
  title: string;
  detail: string;
  onPress: () => void;
  active?: boolean;
  busy?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={busy}
      style={({ pressed }) => [styles.action, active && styles.placeActive, pressed && styles.pressed]}>
      <View style={styles.actionIcon}>
        <Icon size={22} color={colors.charcoal} strokeWidth={2} />
      </View>
      <View style={styles.flex}>
        <Text variant="bodyStrong">{title}</Text>
        <Text variant="label" color={colors.textMuted}>
          {detail}
        </Text>
      </View>
      {busy ? <ActivityIndicator color={colors.ink} /> : null}
    </Pressable>
  );
}

const styles = createStyles(() => ({
  sticky: { paddingTop: space[2], paddingBottom: space[2] },
  root: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: gutter, paddingBottom: space[3] },
  title: { flex: 1, textAlign: 'center' },
  headerSpacer: { width: 48 },
  content: { paddingHorizontal: gutter, paddingTop: space[3] },
  actions: { gap: space[2] },
  action: {
    minHeight: 72,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: space[4],
    paddingVertical: space[3],
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
  },
  actionIcon: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.lime, alignItems: 'center', justifyContent: 'center' },
  overline: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: space[2], marginTop: space[7], marginBottom: space[3] },
  list: { gap: space[2] },
  place: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  swipe: { overflow: 'visible' }, // the row slides off the page's edge, not into a cut
  deleteWrap: { width: DELETE_W, paddingLeft: space[2] },
  delete: { flex: 1, borderRadius: radius.lg, backgroundColor: colors.dangerSoft, alignItems: 'center', justifyContent: 'center', gap: space[1] },
  deletePressed: { opacity: 0.7 },
  deleteText: { fontFamily: 'Geist_600SemiBold' },
  placeActive: { borderColor: colors.ink, borderWidth: 1.5 },
  placeMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    minHeight: 76,
    paddingLeft: space[4],
    paddingVertical: space[3],
  },
  pressed: { backgroundColor: colors.bg },
  icon: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.surfaceMuted, alignItems: 'center', justifyContent: 'center' },
  iconActive: { backgroundColor: colors.limeSoft },
  shrink: { flexShrink: 1 },
  labelRow: { flexDirection: 'row', alignItems: 'center', gap: space[2] },
  edit: { width: 56, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
  flex: { flex: 1, gap: 2 },
  empty: { paddingVertical: space[6], paddingHorizontal: space[4] },
}));
