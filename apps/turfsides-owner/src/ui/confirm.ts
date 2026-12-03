import { Alert, Platform } from 'react-native';

/**
 * Ask before anything is deleted, removed or signed out: the phone's own alert with a red action
 * button and Cancel (a browser confirm on web, where Alert does nothing).
 */
export function confirmDelete({ title, message, action = 'Delete', onConfirm }: { title: string; message?: string; action?: string; onConfirm: () => void }) {
  if (Platform.OS === 'web') {
    if (window.confirm(message ? `${title}\n\n${message}` : title)) onConfirm();
    return;
  }
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    { text: action, style: 'destructive', onPress: onConfirm },
  ]);
}
