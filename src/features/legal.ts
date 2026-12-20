import { router } from 'expo-router';
import { Linking } from 'react-native';

import { Alert } from '@/components/ui/dialog';
import type { LegalPage } from '@/features/legal-content';

/** Opens a legal page inside the app (src/app/legal/[page].tsx). The text is in legal-content.ts. */
export function openLegal(page: LegalPage) {
  router.push({ pathname: '/legal/[page]', params: { page } });
}

/** TurfSides support on WhatsApp. `wa.me` opens the chat in the WhatsApp app (or its web page if it isn't installed). */
export const SUPPORT_WHATSAPP = { number: '8801832768872', display: '+880 1832-768872' } as const;

export function openWhatsAppSupport() {
  const text = encodeURIComponent('Hi TurfSides, I need help with ');
  void Linking.openURL(`https://wa.me/${SUPPORT_WHATSAPP.number}?text=${text}`).catch(() =>
    Alert.alert('Couldn’t open WhatsApp', `Message us on WhatsApp at ${SUPPORT_WHATSAPP.display}.`),
  );
}
