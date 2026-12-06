import { Phone } from 'lucide-react-native';
import { Linking, View } from 'react-native';

import { Avatar } from '@/components/ui/avatar';
import { IconButton } from '@/components/ui/icon-button';
import { Text } from '@/components/ui/text';
import { colors, space } from '@/theme/tokens';
import { createStyles } from '@/theme/styles';

/**
 * A Bangladesh mobile number in full: "+8801762345908". Accounts store 10 digits ("1762345908"),
 * people type "01762345908" or "+880 1762…"; anything else is left as it is.
 */
export function fullPhone(p: string) {
  const d = p.replace(/\D/g, '');
  if (/^1\d{9}$/.test(d)) return `+880${d}`;
  if (/^01\d{9}$/.test(d)) return `+880${d.slice(1)}`;
  if (/^8801\d{9}$/.test(d)) return `+${d}`;
  return p;
}

/** "1762345908" / "+8801762345908" → "01762 345908": the full local number, as people write it. */
export function formatPhone(p: string) {
  const m = /^\+880(1\d{3})(\d{6})$/.exec(fullPhone(p));
  return m ? `0${m[1]} ${m[2]}` : p;
}

/** A tel: link that dials from any phone (with the country code). */
export const telLink = (p: string) => `tel:${fullPhone(p)}`;

/** A squad contact: who, their number, and a call button. */
export function ContactRow({ name, phone, avatar, caption }: { name: string; phone: string; avatar?: string | null; caption?: string }) {
  return (
    <View style={styles.row}>
      <Avatar name={name} uri={avatar ?? null} size={44} />
      <View style={styles.text}>
        {caption ? (
          <Text variant="caption" color={colors.textMuted}>
            {caption}
          </Text>
        ) : null}
        <Text variant="bodyStrong" numberOfLines={1}>
          {name}
        </Text>
        <Text variant="label" color={colors.textMuted} selectable numberOfLines={1}>
          {formatPhone(phone)}
        </Text>
      </View>
      <IconButton icon={Phone} label={`Call ${name}`} variant="lime" size={44} onPress={() => Linking.openURL(telLink(phone))} />
    </View>
  );
}

const styles = createStyles(() => ({
  row: { flexDirection: 'row', alignItems: 'center', gap: space[3] },
  text: { flex: 1, minWidth: 0, gap: 1 },
}));
