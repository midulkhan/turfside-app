import { memo, useState } from 'react';
import { StyleSheet, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';

import { colors } from '@/theme/tokens';

const BAND = 64;
const TILT = 24; // degrees
const RAD = (TILT * Math.PI) / 180;

/**
 * The mown stripes of a pitch, very faint, behind a page. It stays still while the page scrolls.
 * Plain views turned once (no image, no SVG bitmap), so it costs nothing at any size.
 * `fill`: follow the parent's own height (a long page that scrolls with its background).
 */
export const Stripes = memo(function Stripes({ fill, style }: { fill?: boolean; style?: StyleProp<ViewStyle> }) {
  const window = useWindowDimensions();
  const [box, setBox] = useState({ w: 0, h: 0 });
  const w = box.w || window.width;
  const h = fill ? box.h : box.h || window.height;
  // The turned sheet has to reach all four corners.
  const sheetW = w * Math.cos(RAD) + h * Math.sin(RAD) + BAND;
  const sheetH = h * Math.cos(RAD) + w * Math.sin(RAD) + BAND;
  const bands = Math.ceil(sheetW / (BAND * 2));
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout;
        if (Math.abs(width - box.w) > 1 || Math.abs(height - box.h) > 1) setBox({ w: width, h: height });
      }}
      style={[StyleSheet.absoluteFill, { overflow: 'hidden' }, style]}>
      {h ? (
        <View
          style={{
            position: 'absolute',
            width: sheetW,
            height: sheetH,
            left: (w - sheetW) / 2,
            top: (h - sheetH) / 2,
            transform: [{ rotate: `${TILT}deg` }],
          }}>
          {Array.from({ length: bands }, (_, i) => (
            <View key={i} style={{ position: 'absolute', top: 0, bottom: 0, left: i * BAND * 2, width: BAND, backgroundColor: colors.stripe }} />
          ))}
        </View>
      ) : null}
    </View>
  );
});
