import Svg, { Circle, Path } from 'react-native-svg';

import type { Sport } from '@/features/api/types';

/** A football, a cricket bat and ball, a shuttlecock: the same line icons as turfsides.com (24-unit grid). */
export function SportIcon({ sport, size = 16, color }: { sport: Sport; size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      {sport === 'football' ? (
        <>
          <Circle cx="12" cy="12" r="10" />
          <Path d="m12 7 4.2 3.1-1.6 4.9H9.4L7.8 10.1z" />
          <Path d="M12 7V2.5M16.2 10.1l4.4-1.5M14.6 15l2.7 3.8M9.4 15l-2.7 3.8M7.8 10.1 3.4 8.6" />
        </>
      ) : sport === 'cricket' ? (
        <>
          <Path d="M14.5 9.5 4.6 19.4a1.4 1.4 0 0 1-2 0 1.4 1.4 0 0 1 0-2l9.9-9.9" />
          <Path d="m12.5 7.5 4-4a1.4 1.4 0 0 1 2 0l2 2a1.4 1.4 0 0 1 0 2l-4 4-4-4Z" />
          <Circle cx="17.5" cy="18.5" r="2.5" />
        </>
      ) : (
        <>
          <Path d="M9 18.5a3 3 0 0 0 6 0V17H9z" />
          <Path d="M9 17 5 3h14l-4 14" />
          <Path d="M10.6 17 9.3 3M13.4 17l1.3-14M5.9 6.5h12.2" />
        </>
      )}
    </Svg>
  );
}
