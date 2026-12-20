import { usePreventRemove } from 'expo-router';
import { useState } from 'react';
import { Alert } from 'react-native';

/**
 * Ask before a form with work in it is closed: the back button, a swipe, or Android's back.
 * On a form's second step, `back` goes to the first one instead of asking (only for going back:
 * opening another page from the side menu still asks).
 * Returns `leave`, for closing the form without asking (after it's saved).
 */
export function useLeaveGuard(on: boolean, o: { title: string; message: string; stay?: string; go?: string; back?: () => void }) {
  const [leaving, setLeaving] = useState(false);
  const allow = usePreventRemove(on && !leaving, ({ data, repeat }) => {
    if (o.back && (data.action.type === 'GO_BACK' || data.action.type === 'POP')) return o.back();
    Alert.alert(o.title, o.message, [
      { text: o.stay ?? 'Keep editing', style: 'cancel' },
      { text: o.go ?? 'Discard', style: 'destructive', onPress: () => (setLeaving(true), repeat()) },
    ]);
  });
  return (then: () => void) => {
    setLeaving(true);
    allow();
    then();
  };
}
