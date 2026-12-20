import { createContext, use, useId, useState, type ReactNode } from 'react';
import { PixelRatio, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { ClipPath, Defs, G, Line, Path, Pattern, Rect } from 'react-native-svg';

/**
 * The ticket shape from the player app (src/components/ticket/notch.tsx): rounded corners and a
 * soft curved bite on each side at the tear line, drawn as one SVG path so it stays crisp.
 */
export function ticketPath(w: number, h: number, r: number, n: number, cy: number, inset = 0) {
  const x0 = inset;
  const y0 = inset;
  const x1 = w - inset;
  const y1 = h - inset;
  const R = Math.min(r, (w - inset * 2) / 2, (h - inset * 2) / 2);
  const k = n / 70;
  const d = 74 * k;
  const hx = 41 * k;
  const hy = 31 * k;
  const c = Math.min(Math.max(cy, y0 + R + n), y1 - R - n);
  return [
    `M${x0 + R} ${y0}`,
    `H${x1 - R}`,
    `Q${x1} ${y0} ${x1} ${y0 + R}`,
    `V${c - n}`,
    `C${x1 - hx} ${c - n} ${x1 - d} ${c - n + hy} ${x1 - d} ${c}`,
    `C${x1 - d} ${c + n - hy} ${x1 - hx} ${c + n} ${x1} ${c + n}`,
    `V${y1 - R}`,
    `Q${x1} ${y1} ${x1 - R} ${y1}`,
    `H${x0 + R}`,
    `Q${x0} ${y1} ${x0} ${y1 - R}`,
    `V${c + n}`,
    `C${x0 + hx} ${c + n} ${x0 + d} ${c + n - hy} ${x0 + d} ${c}`,
    `C${x0 + d} ${c - n + hy} ${x0 + hx} ${c - n} ${x0} ${c - n}`,
    `V${y0 + R}`,
    `Q${x0} ${y0} ${x0 + R} ${y0}`,
    'Z',
  ].join('');
}

const ReportNotch = createContext<((y: number) => void) | null>(null);

/** A view painted as a ticket. Put a <TicketDivider/> inside (as a direct child) for the notches. */
export function TicketSurface({
  fill,
  stroke,
  strokeWidth = 1,
  radius = 14,
  notch = 8,
  hatch,
  hatchColor,
  style,
  children,
}: {
  fill: string;
  stroke?: string;
  strokeWidth?: number;
  radius?: number;
  notch?: number;
  hatch?: boolean;
  hatchColor?: string;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [dividerY, setDividerY] = useState<number | null>(null);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const pr = PixelRatio.get();
  const onLayout = (e: LayoutChangeEvent) => {
    // Whole device pixels, never past the view (Android clips anything outside it).
    const width = Math.floor(e.nativeEvent.layout.width * pr + 0.01) / pr;
    const height = Math.floor(e.nativeEvent.layout.height * pr + 0.01) / pr;
    if (width !== size.w || height !== size.h) setSize({ w: width, h: height });
  };
  const cy = dividerY ?? size.h / 2;
  const sw = stroke ? Math.max(1, Math.round(strokeWidth * pr)) / pr : 0;
  const d = size.w ? ticketPath(size.w, size.h, radius, notch, cy, sw / 2 + 2 / pr) : '';

  return (
    <View style={style} onLayout={onLayout}>
      {size.w ? (
        <Svg pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0 }} width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`}>
          {hatch ? (
            <Defs>
              <Pattern id={`h${uid}`} width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <Line x1="0" y1="0" x2="0" y2="9" stroke={hatchColor ?? stroke ?? '#c9cec3'} strokeWidth="1.4" />
              </Pattern>
              <ClipPath id={`c${uid}`}>
                <Path d={d} />
              </ClipPath>
            </Defs>
          ) : null}
          <Path d={d} fill={fill} />
          {hatch ? (
            <G clipPath={`url(#c${uid})`}>
              <Rect width={size.w} height={size.h} fill={`url(#h${uid})`} opacity={0.55} />
            </G>
          ) : null}
          {stroke ? <Path d={d} fill="none" stroke={stroke} strokeWidth={sw} strokeLinejoin="round" strokeLinecap="round" /> : null}
        </Svg>
      ) : null}
      <ReportNotch value={setDividerY}>{children}</ReportNotch>
    </View>
  );
}

/** The dashed tear line; as a direct child of <TicketSurface/> it also places the notches. */
export function TicketDivider({ inset = 14, dashColor, gap = 7 }: { inset?: number; dashColor: string; gap?: number }) {
  const report = use(ReportNotch);
  const [w, setW] = useState(0); // measured: a "100%" line keeps its old length when the ticket is resized (an iPad turned)
  const line = Math.max(0, w - inset * 2);
  return (
    <View style={{ height: gap * 2, justifyContent: 'center' }} onLayout={(e) => {
        setW(e.nativeEvent.layout.width);
        report?.(e.nativeEvent.layout.y + e.nativeEvent.layout.height / 2);
      }}>
      {line ? (
        <Svg key={line} width={line} height={1.5} style={{ marginHorizontal: inset }}>
          <Line x1={0} y1={0.75} x2={line} y2={0.75} stroke={dashColor} strokeWidth={1.5} strokeDasharray="5 4" />
        </Svg>
      ) : null}
    </View>
  );
}
