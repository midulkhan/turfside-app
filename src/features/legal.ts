import * as WebBrowser from 'expo-web-browser';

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
