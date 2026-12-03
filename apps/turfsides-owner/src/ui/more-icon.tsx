import Svg, { Circle, Path, Rect } from 'react-native-svg';

import { useTheme } from './theme';

/**
 * The More tab's icon, after the Finlivo Business app's: four shapes for "everything else" — a
 * rounded square, a filled diamond, a circle and a rounded square. The outlines take the tab's
 * colour; the diamond is TurfSides lime on the dark bar and turns ink on the lime "selected" pill.
 * Same 24-unit grid and stroke weights as the lucide icons beside it.
 */
export function MoreIcon({ size = 21, color, strokeWidth = 2, focused }: { size?: number; color: string; strokeWidth?: number; focused?: boolean }) {
  const { c } = useTheme();
  const diamond = focused ? c.onLime : c.lime;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Rect x={3} y={3} width={7.5} height={7.5} rx={2} stroke={color} strokeWidth={strokeWidth} />
      {/* Diamond: corners slightly rounded, a touch bigger than the outlined cells so it reads as the accent. */}
      <Path d="M17.25 2.4 Q17.6 2.4 17.85 2.65 L21.35 6.15 Q21.6 6.4 21.6 6.75 Q21.6 7.1 21.35 7.35 L17.85 10.85 Q17.6 11.1 17.25 11.1 Q16.9 11.1 16.65 10.85 L13.15 7.35 Q12.9 7.1 12.9 6.75 Q12.9 6.4 13.15 6.15 L16.65 2.65 Q16.9 2.4 17.25 2.4 Z" fill={diamond} />
      <Circle cx={6.75} cy={17.25} r={3.75} stroke={color} strokeWidth={strokeWidth} />
      <Rect x={13.5} y={13.5} width={7.5} height={7.5} rx={2} stroke={color} strokeWidth={strokeWidth} />
    </Svg>
  );
}
