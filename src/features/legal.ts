import * as WebBrowser from 'expo-web-browser';
import { Linking } from 'react-native';

import { Alert } from '@/components/ui/dialog';

/**
 * TurfSides legal pages live on the website (turfsides.com) — the apps only link to them, never copy the text.
 * See docs: app-handoff-legal-pages.md.
 */
export const LEGAL = {
  terms: 'https://turfsides.com/terms',
  privacy: 'https://turfsides.com/privacy',
  refund: 'https://turfsides.com/refund-policy',
  deleteAccount: 'https://turfsides.com/delete-account',
} as const;

/** Opens a legal page in the in-app browser. */
export function openLegal(page: keyof typeof LEGAL) {
  void WebBrowser.openBrowserAsync(LEGAL[page]).catch(() => {});
}

/** TurfSides support on WhatsApp. `wa.me` opens the chat in the WhatsApp app (or its web page if it isn't installed). */
export const SUPPORT_WHATSAPP = { number: '8801832768872', display: '+880 1832-768872' } as const;

export function openWhatsAppSupport() {
  const text = encodeURIComponent('Hi TurfSides, I need help with ');
  void Linking.openURL(`https://wa.me/${SUPPORT_WHATSAPP.number}?text=${text}`).catch(() =>
    Alert.alert('Couldn’t open WhatsApp', `Message us on WhatsApp at ${SUPPORT_WHATSAPP.display}.`),
  );
}
