import * as Device from 'expo-device';
import { Platform } from 'react-native';

import { setDeviceLabel } from '@/api/http';

/** "TurfSides Partner · iPhone 16 Pro" — shown under the owner's Signed-in devices. */
export function installDeviceLabel() {
  const model = Device.modelName ?? (Platform.OS === 'ios' ? 'iPhone' : Platform.OS === 'android' ? 'Android phone' : 'Web');
  setDeviceLabel(`TurfSides Partner · ${model}`);
}
