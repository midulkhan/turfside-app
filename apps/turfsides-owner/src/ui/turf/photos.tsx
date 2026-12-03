import * as ImagePicker from 'expo-image-picker';
import { ChevronLeft, ChevronRight, ImagePlus, RotateCw, Star, X } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { ActivityIndicator, Alert, Image, Pressable, View } from 'react-native';

import { uploadPhoto } from '@/api/uploads';
import { MAX_PHOTOS, uid, type PhotoItem } from '@/lib/pricing';
import { Badge, Button, T } from '@/ui/kit';
import { confirmDelete } from '@/ui/confirm';
import { useTheme } from '@/ui/theme';

import { Group, SectionCard, type EditorProps } from './bits';

/** 2. Photos: pick from the library, upload in the background, reorder, cover first. */
export function Photos({ d, up, err, at, section }: EditorProps) {
  const { c } = useTheme();
  const patch = (id: string, p: Partial<PhotoItem>) => up((x) => ({ photos: x.photos.map((y) => (y.id === id ? { ...y, ...p } : y)) }));

  const upload = (id: string, uri: string) => {
    patch(id, { busy: true, failed: undefined });
    uploadPhoto('venue', uri)
      .then((r) => patch(id, { url: r.url, busy: false }))
      .catch((e: Error) => patch(id, { busy: false, failed: e.message || 'Couldn’t upload the photo.' }));
  };

  const pick = async () => {
    const room = MAX_PHOTOS - d.photos.length;
    if (room <= 0) return;
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      selectionLimit: room,
      orderedSelection: true,
      quality: 1,
    });
    if (res.canceled) return;
    const items = res.assets.slice(0, room).map((a) => ({ id: uid('p'), url: null, local: a.uri, busy: true }) satisfies PhotoItem);
    if (res.assets.length > room) Alert.alert('Up to 10 photos', `Only the first ${room} were added.`);
    up((x) => ({ photos: [...x.photos, ...items].slice(0, MAX_PHOTOS) }));
    items.forEach((p) => upload(p.id, p.local));
  };

  const move = (i: number, to: number) =>
    up((x) => {
      const list = [...x.photos];
      const [p] = list.splice(i, 1);
      list.splice(to, 0, p!);
      return { photos: list };
    });
  const remove = (id: string) =>
    confirmDelete({
      title: 'Remove this photo?',
      message: 'It comes off the turf page when you save.',
      action: 'Remove',
      onConfirm: () => up((x) => ({ photos: x.photos.filter((y) => y.id !== id) })),
    });

  return (
    <SectionCard title="Photos" help="Up to 10. The cover photo shows first in the app. Photos are compressed before upload." onLayout={section('photos')}>
      <Group
        onLayout={at('photos')}
        error={err('photos')}
        right={
          <T size={12} weight="semibold" color={c.dim} tabular>
            {d.photos.length}/{MAX_PHOTOS}
          </T>
        }
        label={d.photos.length ? 'Your photos' : undefined}
      >
        {d.photos.map((p, i) => (
          <View key={p.id} style={{ flexDirection: 'row', gap: 12, alignItems: 'center', borderWidth: 1, borderColor: p.failed ? c.danger : c.line, borderRadius: 14, padding: 8 }}>
            <View style={{ width: 96, height: 72, borderRadius: 10, overflow: 'hidden', backgroundColor: c.muted }}>
              <Image source={{ uri: p.local ?? p.url ?? undefined }} style={{ width: '100%', height: '100%' }} resizeMode="cover" accessibilityIgnoresInvertColors />
              {p.busy ? (
                <View style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: c.scrim }}>
                  <ActivityIndicator color="#ffffff" />
                </View>
              ) : null}
            </View>
            <View style={{ flex: 1, gap: 6 }}>
              {i === 0 ? <Badge label="Cover" tone="lime" /> : null}
              {p.failed ? (
                <T size={12} color={c.danger} numberOfLines={2}>
                  {p.failed}
                </T>
              ) : p.busy ? (
                <T size={12} color={c.dim}>
                  Uploading…
                </T>
              ) : null}
              <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                <Tool label="Move left" disabled={i === 0} onPress={() => move(i, i - 1)}>
                  <ChevronLeft size={17} color={c.text} />
                </Tool>
                <Tool label="Move right" disabled={i === d.photos.length - 1} onPress={() => move(i, i + 1)}>
                  <ChevronRight size={17} color={c.text} />
                </Tool>
                {i > 0 ? (
                  <Tool label="Set as cover" onPress={() => move(i, 0)}>
                    <Star size={16} color={c.text} />
                  </Tool>
                ) : null}
                {p.failed && p.local ? (
                  <Tool label="Try again" onPress={() => upload(p.id, p.local!)}>
                    <RotateCw size={16} color={c.text} />
                  </Tool>
                ) : null}
                <Tool label="Remove photo" danger onPress={() => remove(p.id)}>
                  <X size={17} color={c.danger} />
                </Tool>
              </View>
            </View>
          </View>
        ))}
        {d.photos.length < MAX_PHOTOS ? (
          <Button kind="outline" label={d.photos.length ? 'Add photos' : 'Pick photos'} icon={(fg) => <ImagePlus size={17} color={fg} />} onPress={() => void pick()} />
        ) : null}
      </Group>
    </SectionCard>
  );
}

function Tool({ label, onPress, disabled, danger, children }: { label: string; onPress: () => void; disabled?: boolean; danger?: boolean; children: ReactNode }) {
  const { c } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => ({
        height: 34,
        minWidth: 34,
        paddingHorizontal: 8,
        borderRadius: 10,
        flexDirection: 'row',
        gap: 4,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: pressed ? c.muted : danger ? c.dangerSoft : c.chip,
        opacity: disabled ? 0.35 : 1,
      })}
    >
      {children}
      {label === 'Set as cover' ? (
        <T size={12} weight="semibold">
          Set as cover
        </T>
      ) : null}
    </Pressable>
  );
}
