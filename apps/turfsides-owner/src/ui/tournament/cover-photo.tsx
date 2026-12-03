import * as ImagePicker from 'expo-image-picker';
import { ImagePlus } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Image, Pressable, View } from 'react-native';

import { uploadPhoto } from '@/api/uploads';
import { Button, T } from '@/ui/kit';
import { confirmDelete } from '@/ui/confirm';
import { useTheme } from '@/ui/theme';

/** Cover photo: pick from the library, compress and upload, then change or remove it. */
export function CoverPhoto({
  url,
  onChange,
  onBusy,
}: {
  url: string | null;
  onChange: (url: string | null) => void;
  onBusy?: (busy: boolean) => void;
}) {
  const { c } = useTheme();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pick = async () => {
    setError(null);
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [16, 9], quality: 1 });
    if (res.canceled || !res.assets[0]) return;
    setBusy(true);
    onBusy?.(true);
    try {
      const up = await uploadPhoto('venue', res.assets[0].uri);
      onChange(up.url);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t upload the photo. Try again.');
    } finally {
      setBusy(false);
      onBusy?.(false);
    }
  };

  return (
    <View style={{ gap: 8 }}>
      <T size={13} weight="medium" color={c.dim}>
        Cover photo
      </T>
      {url ? (
        <View style={{ borderRadius: 14, overflow: 'hidden', borderWidth: 1, borderColor: c.line }}>
          <Image
            source={{ uri: url }}
            style={{ width: '100%', aspectRatio: 16 / 9, backgroundColor: c.chip }}
            accessibilityLabel="Cover photo"
          />
          {busy ? (
            <View style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: c.scrim }}>
              <ActivityIndicator color="#ffffff" />
            </View>
          ) : null}
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Add a cover photo"
          disabled={busy}
          onPress={() => void pick()}
          style={({ pressed }) => ({
            aspectRatio: 16 / 9,
            borderRadius: 14,
            borderWidth: 1,
            borderStyle: 'dashed',
            borderColor: c.dash,
            backgroundColor: c.card,
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            opacity: pressed ? 0.85 : 1,
          })}>
          {busy ? <ActivityIndicator color={c.dim} /> : <ImagePlus size={26} color={c.dim} />}
          <T size={13} weight="semibold" color={c.dim}>
            {busy ? 'Uploading…' : 'Add a cover photo'}
          </T>
        </Pressable>
      )}
      {url ? (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Button small kind="outline" label="Change photo" disabled={busy} onPress={() => void pick()} style={{ flex: 1 }} />
          <Button small kind="danger" label="Remove" disabled={busy} onPress={() => confirmDelete({ title: 'Remove the cover photo?', message: 'It comes off the tournament when you save.', action: 'Remove', onConfirm: () => onChange(null) })} style={{ flex: 1 }} />
        </View>
      ) : null}
      {error ? (
        <T size={12} color={c.danger}>
          {error}
        </T>
      ) : null}
    </View>
  );
}
