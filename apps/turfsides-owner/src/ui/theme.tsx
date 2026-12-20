import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';

import { prefs } from '@/lib/storage';

/** Colours from the owner app design (design/Home.dc.html), matching the web dashboard's tokens. */
const light = {
  bg: '#f4f5f0',
  card: '#ffffff',
  line: '#e1e4dc',
  text: '#12171a',
  dim: '#5d6569',
  subtle: '#858d91',
  hero: '#12171a',
  heroRaised: '#222a2e',
  heroLine: '#3a4549',
  heroDim: '#aab3b7',
  chip: '#eef0ea',
  muted: '#eceee8',
  lime: '#ddf85c',
  onLime: '#12171a',
  limeSoft: '#f3fccb',
  limeLine: '#d7ee7f',
  limeText: '#4e6b00',
  orange: '#c2410c',
  orangeDot: '#ff5a1f',
  orangeSoft: '#fff1e9',
  orangeLine: '#fbd5c3',
  info: '#2f5bb7',
  infoSoft: '#eef3ff',
  infoLine: '#cfdcfb',
  success: '#2f7a3a',
  successSoft: '#e6f4e8',
  warning: '#b54708',
  warningSoft: '#fff6e5',
  danger: '#d92d20',
  dangerSoft: '#feeceb',
  dash: '#c9cec3',
  barOn: '#12171a',
  bar: '#cfd4ca',
  scrim: 'rgba(18,23,26,0.55)',
};
export type Palette = typeof light;

const dark: Palette = {
  bg: '#0d1113',
  card: '#161c1e',
  line: '#263034',
  text: '#f2f4f1',
  dim: '#9aa3a7',
  subtle: '#7d8689',
  hero: '#1d2528',
  heroRaised: '#263034',
  heroLine: '#3a4549',
  heroDim: '#aab3b7',
  chip: '#20282b',
  muted: '#1b2224',
  lime: '#ddf85c',
  onLime: '#12171a',
  limeSoft: '#27300f',
  limeLine: '#3b4a12',
  limeText: '#c8e64f',
  orange: '#ff6a33',
  orangeDot: '#ff6a33',
  orangeSoft: '#3a1d10',
  orangeLine: '#5a2c16',
  info: '#7ea6ff',
  infoSoft: '#172338',
  infoLine: '#25385a',
  success: '#6fd27f',
  successSoft: '#13301a',
  warning: '#f5a35c',
  warningSoft: '#33260f',
  danger: '#ff6b5e',
  dangerSoft: '#3a1a17',
  dash: '#3a4549',
  barOn: '#ddf85c',
  bar: '#3a4549',
  scrim: 'rgba(0,0,0,0.62)',
};

export const font = {
  regular: 'Geist_400Regular',
  medium: 'Geist_500Medium',
  semibold: 'Geist_600SemiBold',
  bold: 'Geist_700Bold',
};

export type ThemePref = 'system' | 'light' | 'dark';
type Ctx = { c: Palette; dark: boolean; pref: ThemePref; /** The saved choice has been read. */ loaded: boolean; setPref: (p: ThemePref) => void };
const ThemeCtx = createContext<Ctx>({ c: light, dark: false, pref: 'system', loaded: false, setPref: () => {} });

export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [pref, setPrefState] = useState<ThemePref>('system');
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    prefs
      .get('ts.theme')
      .then((v) => (v === 'light' || v === 'dark' ? setPrefState(v) : undefined))
      .catch(() => {})
      .finally(() => setLoaded(true));
  }, []);
  const value = useMemo<Ctx>(() => {
    const isDark = pref === 'system' ? system === 'dark' : pref === 'dark';
    return {
      c: isDark ? dark : light,
      dark: isDark,
      pref,
      loaded,
      setPref: (p) => {
        setPrefState(p);
        void prefs.set('ts.theme', p);
      },
    };
  }, [loaded, pref, system]);
  return <ThemeCtx.Provider value={value}>{children}</ThemeCtx.Provider>;
}

export const useTheme = () => useContext(ThemeCtx);
