import { Alert, Linking } from 'react-native';

/** TurfSides support on WhatsApp, the same number as the player app. Opens the chat, or its web page without the app. */
const SUPPORT = { number: '8801832768872', display: '+880 1832-768872' } as const;

export function openSupport() {
  const text = encodeURIComponent('Hi TurfSides, I need help with TurfSides Partner: ');
  void Linking.openURL(`https://wa.me/${SUPPORT.number}?text=${text}`).catch(() =>
    Alert.alert('Couldn’t open WhatsApp', `Message us on WhatsApp at ${SUPPORT.display}.`),
  );
}
