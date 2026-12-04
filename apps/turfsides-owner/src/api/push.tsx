import { useQueryClient } from '@tanstack/react-query';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { AndroidImportance, AndroidNotificationVisibility } from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';

import * as api from '@/api/client';
import { qk } from '@/api/queries';
import { useSession } from '@/api/session';

/**
 * Push on the TurfSides Partner app: new bookings, cancellations, reviews and team sign-ups,
 * sent by the server (the partner inbox) through Expo's push service. Needs a development or
 * store build with an EAS project id: Expo Go on Android has no push (SDK 53+).
 */
const supported =
  Platform.OS !== 'web' &&
  Device.isDevice &&
  !(Platform.OS === 'android' && Constants.executionEnvironment === ExecutionEnvironment.StoreClient);

const projectId: string | undefined = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;

type PushData = { kind?: string; ref?: string | null; partner?: boolean };

// While the app is open, still show the banner (the inbox and lists refresh live as well).
if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: true }),
  });
}

/** Where a tap on a push goes: the same place as tapping it in the inbox. */
export function openPush(d: PushData | undefined) {
  if ((d?.kind === 'booking' || d?.kind === 'cancel') && d.ref) router.push({ pathname: '/booking/[id]', params: { id: d.ref } });
  else if (d?.kind === 'review') router.push('/reviews');
  else if (d?.kind === 'tournament') router.push('/tournaments');
  else router.push('/notifications');
}

/** Ask once, get this phone's token and hand it to the server. Quietly does nothing if it can't. */
async function register() {
  if (!supported || !projectId) return;
  if (Platform.OS === 'android') {
    // Must exist before the permission prompt on Android 13+; the server sends `channelId: 'default'`.
    await Notifications.setNotificationChannelAsync('default', {
      name: 'Bookings and reviews',
      importance: AndroidImportance.HIGH,
      vibrationPattern: [0, 200, 120, 200],
      lightColor: '#DDF65A',
      lockscreenVisibility: AndroidNotificationVisibility.PUBLIC,
    });
  }
  let { status } = await Notifications.getPermissionsAsync();
  if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status;
  if (status !== 'granted') return;
  const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
  await api.registerPushToken(token, Platform.OS === 'ios' ? 'ios' : 'android');
}

/** Mount once inside the signed-in app: registers the phone, keeps lists live, opens a tapped push. */
export function PushManager() {
  const { user } = useSession();
  const qc = useQueryClient();
  const userId = user?.id;

  // Register after every sign-in (the server ties the phone to this sign-in).
  useEffect(() => {
    if (userId) register().catch(() => {});
  }, [userId]);

  // News arrived while the app is open: refresh the inbox and everything live.
  useEffect(() => {
    if (!supported) return;
    const sub = Notifications.addNotificationReceivedListener(() => void qc.invalidateQueries({ queryKey: ['live'] }));
    return () => sub.remove();
  }, [qc]);

  // Tapped a push (also the one that launched the app): open what it is about, once.
  const last = Notifications.useLastNotificationResponse();
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (!userId || !last || last.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
    const id = last.notification.request.identifier;
    if (handled.current === id) return;
    handled.current = id;
    void qc.invalidateQueries({ queryKey: qk.inbox });
    const d = last.notification.request.content.data as PushData | undefined;
    setTimeout(() => openPush(d), 250); // let the first screen mount on a cold start
    Notifications.clearLastNotificationResponseAsync().catch(() => {});
  }, [last, userId, qc]);

  return null;
}
