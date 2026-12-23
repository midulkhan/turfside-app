import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { todayDhaka } from './format';

/** Today in Dhaka, kept right while the app stays open past midnight or comes back the next day. */
export function useToday() {
  const [today, setToday] = useState(() => todayDhaka());
  useEffect(() => {
    const check = () => setToday(todayDhaka());
    const t = setInterval(check, 30_000);
    const sub = AppState.addEventListener('change', (s) => s === 'active' && check());
    return () => {
      clearInterval(t);
      sub.remove();
    };
  }, []);
  return today;
}
